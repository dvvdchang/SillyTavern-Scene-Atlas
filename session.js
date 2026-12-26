import { clamp, label, pointName, selectNearby, summary, valid, coordinates } from './geo.js';
import { detect, rankMatches, messagePlace, variablePlace, motionFragment, inferLocal } from './locate.js';

export const KEY = 'scene_atlas_v1';
const DEFAULTS = { enabled: false, locked: false, auto: true, radius: 500, count: 6, budget: 240, trail: [] };
export const radii = [250, 500, 1000, 3000, 10000, 30000];
function stateFor(ctx) {
    const raw = ctx?.chatMetadata?.[KEY] || {};
    return { ...DEFAULTS, ...raw, enabled: raw.enabled === true, locked: raw.locked === true,
        auto: raw.auto !== false, radius: radii.includes(raw.radius) ? raw.radius : 500,
        count: clamp(Math.round(raw.count) || 6, 1, 12), budget: clamp(Math.round(raw.budget) || 240, 120, 500),
        pin: raw.locked === true && valid(raw.pin?.point) ? raw.pin : null,
        trail: Array.isArray(raw.trail) ? raw.trail.filter(r => valid(r?.point) || label(r?.awaiting)).slice(-24) : [] };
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
const shortPoint = p => ({ lat: p.lat, lon: p.lon, name: label(p.name) || pointName(p), area: label(p.area, 80) });

export function session(context, provider, paint, infer = inferLocal) {
    let id = '', storage, state, active, task, status = '', results = [], pending = '', disposed = false;
    let searching = false, assist = false;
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
    const row = () => state.pin ?? state.trail.findLast(r => matches(context().chat, r));
    const lastConfirmed = () => state.pin ?? state.trail.findLast(r => r.point && matches(context().chat, r));
    const prompt = text => context().setExtensionPrompt(KEY, text, 1, 1, false, 0);

    function render() {
        if (disposed) return;
        const ctx = context(), available = !!live();
        const enabled = available && state.enabled;
        // Browsing the last pin is safe. Describing it as the current scene while in transit isn't.
        const current = available ? row() : undefined;
        const awaiting = label(current?.awaiting);
        const last = awaiting ? lastConfirmed() : current;
        const point = last?.point;
        const story = ctx.chat?.slice(-3).filter(m => !m.is_system) ?? [];
        const selected = enabled && !awaiting && point && Array.isArray(last.places) ? selectNearby(point, last.places, state.radius, state.count, story) : [];
        const background = enabled && !awaiting && !active?.inferring && point ? summary(point, selected, state.budget) : '';
        prompt(background);
        paint({ ...state, available, enabled, point, selected, background, status, results, pending, searching, awaiting, assist,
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
        assist = false;
        prompt('');
        provider.clear();
        const ctx = context();
        id = identity(ctx);
        storage = ctx.chatMetadata;
        state = stateFor(ctx);
        // Migrate pre-0.2 locks without consulting another chat's history.
        if (state.locked && !state.pin) {
            state.pin = lastConfirmed() ?? null;
            state.locked = Boolean(state.pin);
            save();
        }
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
    function record(a, data) {
        const trail = state.trail.filter(r => r.i <= a.i && (r.i !== a.i || r.mark !== a.mark));
        const entry = { i: a.i, mark: a.mark, ...data };
        trail.push(entry);
        if (state.locked && data.point) state.pin = entry;
        state.trail = trail.slice(-24);
        save();
        render();
    }
    function write(a, point, source, places, failed = false) {
        record(a, {source, point: shortPoint(point), places, failed});
    }

    async function setPoint(p, source = '手动', a) {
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
            const places = await provider.nearby(point, state.radius, job.signal);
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
        const coords = !automatic && coordinates(q);
        if (coords) {
            cancel();
            results = [{ ...coords, name: pointName(coords), area: '坐标' }];
            status = '确认坐标后设为当前位置';
            render();
            return;
        }
        const origin = lastConfirmed()?.point;
        if (automatic) record(a, { awaiting: q });
        const job = start(a, automatic ? '正在核对「' + q + '」…' : '正在搜索…');
        try {
            const choices = await provider.search(q, job.signal);
            if (!job.valid()) return;
            const { auto, candidates } = rankMatches(q, choices, origin);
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

    async function consultLocal(fragment, a, isUser) {
        const job = start({ ...a, automatic:true, inferring:true }, '本机模型正在识别位置…');
        try {
            const name = await infer(fragment, isUser, job.signal);
            if (!job.valid()) return;
            if (!name || name === row()?.point?.name) return finish(job, '');
            return search(name, true, { ...a, automatic:true, query:name, source:'本机模型' });
        } catch {
            finish(job, '本机模型不可用，继续使用本地规则。请检查 Ollama 和 qwen3.5:4b。');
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
        // Do not let a narrator echoing a stale location erase the player's pending arrival.
        if (!force && previous?.awaiting && chat[previous.i]?.is_user && !chat[i]?.is_user) return;
        const chatValue = variablePlace(storage.variables);
        const field = supplied || messagePlace(chat[i]) || (previousVariable !== chatValue ? chatValue : '');
        previousVariable = chatValue;
        if (!force && previous?.i === i && previous.mark === a.mark && (!field || previous.source === '手动')) return;
        const name = field || detect(chat[i], context().name1);
        if (!name && assist && !searching && !previous?.awaiting) {
            const fragment = motionFragment(chat[i]);
            if (fragment) return consultLocal(fragment, a, !!chat[i].is_user);
        }
        if (!name || (previous?.point?.name === name && !previous.failed)) return;
        if (active?.query === name && active.i === a.i && active.mark === a.mark) return;
        if (!force && previous?.awaiting === name && previous.i === i && previous.mark === a.mark) return;
        return search(name, true, { ...a, automatic: true, query: name, source: field ? '变量' : '剧情' });
    }
    function scan() {
        if (!ready() || state.locked || !state.auto) return;
        const { chat, name1 } = context();
        const field = messagePlace(chat.at(-1)) || variablePlace(storage.variables);
        if (field) return follow(chat.length - 1, true, field);
        for (let i = chat.length - 1; i >= Math.max(0, chat.length - 6); i--) {
            if (messagePlace(chat[i]) || detect(chat[i], name1) || (assist && motionFragment(chat[i]))) return follow(i, true);
        }
        cancel();
        status = '最近对话没有明确位置，请搜索地名或点地图';
        render();
    }
    async function refresh(force = true) {
        if (!ready() || searching) return;
        const last = row();
        if (!last?.point) return;
        const a = state.locked ? anchor(context().chat) : { i: last.i, mark: last.mark };
        const job = start(a, '正在刷新周边…');
        try {
            const places = await provider.nearby(last.point, state.radius, job.signal, { force });
            if (!job.valid()) return;
            write(a, last.point, last.source, places);
            finish(job, places.length ? '周边已更新' : '范围内未找到有名称的地点，可扩大范围');
        } catch (error) {
            finish(job, '刷新失败，已保留原数据。' + error.message);
        }
    }
    function keepPrevious() {
        if (!ready() || !row()?.awaiting) return;
        const last = lastConfirmed();
        if (!last) return;
        cancel();
        write(anchor(context().chat), last.point, '手动', last.places, last.failed);
    }
    function set(key, value) {
        // Never enable loopback requests from a shared chat file or stored metadata.
        if (key === 'assist') {
            if (!live() || !state.enabled || !state.auto) return;
            assist = value === true;
            if (!assist && active?.inferring) cancel();
            render();
            return;
        }
        if (!live() || !['enabled','locked','auto','radius','count','budget'].includes(key)) return;
        if (key !== 'enabled' && key !== 'auto' && !state.enabled) return;
        if (key === 'locked') {
            const current = row();
            if (value && !current?.point) return;
            state.pin = value ? current : null;
        }
        if (['enabled','auto','locked','radius'].includes(key)) cancel();
        state[key] = value;
        state = stateFor({ chatMetadata: { [KEY]: state } });
        if (!state.enabled || !state.auto) assist = false;
        if (!state.enabled) provider.clear();
        save();
        render();
        if (key === 'enabled' && value && !row()) return scan();
        if (key === 'radius') return refresh(false);
    }
    function clear() {
        if (!live()) return;
        cancel();
        state.trail = [];
        state.locked = false;
        state.pin = null;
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
            // A cold local runner can take several seconds. A normal map lookup remains bounded at 1.8 s.
            const waitMs = active?.inferring ? 12000 : 1800;
            try { await Promise.race([update, new Promise(resolve => { timer = setTimeout(resolve, waitMs); })]); }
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
        set, scan, clear, refresh, search, setPoint, keepPrevious,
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
