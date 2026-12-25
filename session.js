import { clamp, label, pointName, selectNearby, summary, valid, coordinates } from './geo.js';
import { detect, rankMatches, messagePlace, variablePlace } from './locate.js';

export const KEY = 'scene_atlas_v1';
const DEFAULTS = { enabled: false, locked: false, auto: true, radius: 500, count: 6, budget: 240, trail: [] };
export const radii = [250, 500, 1000, 3000, 10000, 30000];
function stateFor(ctx) {
    const raw = ctx?.chatMetadata?.[KEY] || {};
    return { ...DEFAULTS, ...raw, enabled: raw.enabled === true, locked: raw.locked === true,
        auto: raw.auto !== false, radius: radii.includes(raw.radius) ? raw.radius : 500,
        count: clamp(Math.round(raw.count) || 6, 1, 12), budget: clamp(Math.round(raw.budget) || 240, 120, 500),
        trail: Array.isArray(raw.trail) ? raw.trail.filter(row => valid(row?.point)).slice(-24) : [] };
}

function identity(ctx) {
    const id = ctx.getCurrentChatId?.() ?? ctx.chatId;
    return id != null && id !== '' && ctx.chatMetadata && Array.isArray(ctx.chat)
        ? JSON.stringify([ctx.groupId ?? null, ctx.characterId ?? null, id]) : '';
}

// A compact change detector, not a copy of the player's private text.
function anchor(chat, i = chat.length - 1) {
    if (i === -1) return { i, mark: 'start' };
    const m = chat[i];
    if (!m) return { i, mark: '' };
    const key = [m.send_date, m.swipe_id ?? 0, m.is_user, m.mes].join('|');
    let hash = 0;
    for (let n = 0; n < key.length; n++) hash = (Math.imul(hash, 31) + key.charCodeAt(n)) | 0;
    return { i, mark: String(hash) };
}
const matches = (chat, a) => a && anchor(chat, a.i).mark === a.mark;
const currentRow = (state, chat) => state.trail.findLast(row => matches(chat, row));
const shortPoint = p => ({ lat: p.lat, lon: p.lon, name: label(p.name) || pointName(p), area: label(p.area, 80) });

export function session(context, provider, paint) {
    let id = '', storage, state, active, task, status = '', results = [], pending = '', disposed = false;
    let searching = false;
    const hooks = [];
    let previousVariable = '';
    const live = () => {
        if (disposed || !id) return false;
        const ctx = context();
        if (id !== identity(ctx)) return false;
        // updateChatMetadata may shallow-copy the container in the same chat.
        if (storage !== ctx.chatMetadata && (!storage[KEY] || storage[KEY] !== ctx.chatMetadata[KEY])) return false;
        storage = ctx.chatMetadata;
        return true;
    };
    const row = () => currentRow(state, context().chat);
    const prompt = text => context().setExtensionPrompt(KEY, text, 1, 1, false, 0);

    function render() {
        if (disposed) return;
        const ctx = context(), available = !!live();
        const enabled = available && state.enabled;
        const last = available ? row() : undefined;
        const point = last?.point;
        const story = ctx.chat?.slice(-3).filter(m => !m.is_system).map(m => String(m.mes).slice(-300)).join(' ') ?? '';
        const selected = enabled && point && Array.isArray(last.places) ? selectNearby(point, last.places, state.radius, state.count, story) : [];
        const background = enabled && point ? summary(point, selected, state.budget) : '';
        prompt(background);
        paint({ ...state, available, enabled, point, selected, background, status, results, pending, searching,
            source: last?.source, failed: last?.failed, title: available ? String(ctx.name2 || '当前聊天') : '请先打开聊天' });
    }

    function save() {
        if (!live()) return;
        storage[KEY] = { ...state };
        context().saveMetadataDebounced();
    }
    function cancel() {
        task?.abort();
        task = null;
        active = null;
        searching = false;
        status = pending = '';
        results = [];
    }
    function load() {
        cancel();
        prompt('');
        provider.clear();
        const ctx = context();
        id = identity(ctx);
        storage = ctx.chatMetadata;
        state = stateFor(ctx);
        previousVariable = variablePlace(storage?.variables);
        render();
    }
    function ready() {
        if (disposed) return false;
        if (!live()) load();
        return live() && state.enabled;
    }
    function start(a, message) {
        cancel();
        active = a;
        task = new AbortController();
        searching = true;
        status = message;
        render();
        const signal = task.signal;
        return { signal, valid: () => !signal.aborted && live() && state.enabled && matches(context().chat, a) };
    }
    function finish(job, message) {
        if (!job.valid()) return;
        task = active = null;
        searching = false;
        status = message;
        render();
    }
    function write(a, point, source, places, failed = false) {
        const trail = state.trail.filter(r => r.i <= a.i && (r.i !== a.i || r.mark !== a.mark));
        trail.push({ ...a, source, point: shortPoint(point), places, failed });
        state.trail = trail.slice(-24);
        save();
        render();
    }

    async function setPoint(p, source = '手动', a, known = null) {
        if (!ready() || !valid(p)) return;
        a ??= anchor(context().chat);
        const job = start(a, '正在获取周边…');
        let point = shortPoint(p);
        // Commit the new anchor first. Never mix old nearby data into the new scene.
        write(a, point, source, [], true);
        try {
            if (!p.name) {
                try {
                    point = await provider.reverse(p, job.signal);
                } catch { /* A coordinate is usable even without an address. */ }
                if (!job.valid()) return;
            }
            const places = known ?? await provider.nearby(point, state.radius, job.signal);
            if (!job.valid()) return;
            write(a, point, source, places);
            finish(job, places.length ? '' : '范围内未找到有名称的地点，可扩大范围');
        } catch (error) {
            if (job.valid()) {
                write(a, point, source, [], true);
                finish(job, '已保留位置。' + error.message);
            }
        }
    }

    async function search(input, automatic = false, a) {
        if (!ready()) return;
        const q = label(input);
        if (!q) return;
        a ??= anchor(context().chat);
        if (automatic && (state.locked || !state.auto)) return;
        const coords = coordinates(q);
        if (coords) {
            cancel();
            results = [{ ...coords, name: pointName(coords), area: '坐标' }];
            status = '确认坐标后设为当前位置';
            render();
            return;
        }
        const job = start(a, automatic ? '正在核对「' + q + '」…' : '正在搜索…');
        try {
            const choices = await provider.search(q, job.signal);
            if (!job.valid()) return;
            const { auto, candidates } = rankMatches(q, choices, row()?.point);
            if (automatic && auto && !state.locked && state.auto) return setPoint(auto, a.source || '剧情', a);
            results = candidates;
            pending = q;
            finish(job, results.length ? '请确认「' + q + '」的位置' : '没找到「' + q + '」，可换用当地名称或点地图');
        } catch (error) {
            if (job.valid()) {
                pending = q;
                finish(job, error.message);
            }
        }
    }

    function follow(i, force = false, supplied = '') {
        if (!ready()) return;
        const chat = context().chat;
        if (active && !matches(chat, active)) cancel();
        render();
        if (!state.auto || state.locked || (!force && searching && !active?.automatic)) return;
        const a = anchor(chat, i);
        const previous = row();
        const chatValue = variablePlace(storage.variables);
        const field = supplied || messagePlace(chat[i]) || (previousVariable !== chatValue ? chatValue : '');
        previousVariable = chatValue;
        if (!force && previous?.i === i && previous.mark === a.mark && (!field || previous.source === '手动')) return;
        const name = field || detect(chat[i], context().name1);
        if (!name || (previous?.point.name === name && !previous.failed)) return;
        return search(name, true, { ...a, automatic: true, source: field ? '变量' : '剧情' });
    }
    function scan() {
        if (!ready() || state.locked || !state.auto) return;
        const { chat, name1 } = context();
        const field = messagePlace(chat.at(-1)) || variablePlace(storage.variables);
        if (field) return follow(chat.length - 1, true, field);
        for (let i = chat.length - 1; i >= Math.max(0, chat.length - 6); i--) {
            if (messagePlace(chat[i]) || detect(chat[i], name1)) return follow(i, true);
        }
        cancel();
        status = '最近对话没有明确位置，请搜索地名或点地图';
        render();
    }
    function refresh() {
        if (!ready()) return;
        const last = row();
        if (last) return setPoint(last.point, last.source, { i: last.i, mark: last.mark });
    }
    function set(key, value) {
        if (!live() || !['enabled','locked','auto','radius','count','budget'].includes(key)) return;
        if (key !== 'enabled' && key !== 'auto' && !state.enabled) return;
        if (['enabled','auto','locked','radius'].includes(key)) cancel();
        state[key] = value;
        state = stateFor({ chatMetadata: { [KEY]: state } });
        if (!state.enabled) provider.clear();
        save();
        render();
        if (key === 'enabled' && value && !row()) return scan();
        if (key === 'radius') return refresh();
    }
    function clear() {
        if (!live()) return;
        cancel();
        state.trail = [];
        state.locked = false;
        provider.clear();
        save();
        render();
    }

    const ctx = context();
    const events = ctx.eventTypes || ctx.event_types;
    function on(key, fn) {
        if (!events[key]) return;
        ctx.eventSource.on(events[key], fn);
        hooks.push(() => ctx.eventSource.removeListener(events[key], fn));
    }
    on('CHAT_CHANGED', load);
    on('APP_READY', load);
    on('GENERATION_AFTER_COMMANDS', (_type, _opts, dryRun) => {
        if (!dryRun && ready()) render();
    });
    on('MESSAGE_SENT', async i => {
        if (!ready()) return;
        const update = follow(i);
        // Bound additional wait on the user's send. Late results apply on the next turn.
        if (update) {
            let timer;
            try { await Promise.race([update, new Promise(resolve => { timer = setTimeout(resolve, 1800); })]); }
            finally { clearTimeout(timer); }
        }
    });
    for (const event of ['MESSAGE_RECEIVED','MESSAGE_EDITED','MESSAGE_UPDATED','MESSAGE_SWIPED']) {
        on(event, i => {
            if (!ready()) return;
            const chat = context().chat;
            if (i === chat.length - 1) void follow(i);
            else render();
        });
    }
    on('MESSAGE_DELETED', () => {
        if (!ready()) return;
        cancel();
        state.trail = state.trail.filter(r => r.i < context().chat.length);
        save();
        render();
    });
    on('GENERATION_STOPPED', () => { cancel(); render(); });
    load();
    return {
        set, scan, clear, refresh, search, setPoint,
        dismiss() { cancel(); render(); },
        dispose() {
            disposed = true;
            cancel();
            for (const off of hooks) off();
            provider.clear();
            prompt('');
        },
    };
}
