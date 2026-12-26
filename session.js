import { clamp, label, pointName, selectNearby, summary, valid, coordinates } from './geo.js';
import { detectScene, rankMatches, messagePlace, variablePlace, sceneResult } from './locate.js';
import { bindSceneFormatter, prepareScenePrompt, TAG_RULE } from './scene-tag.js';
import { cityOf, knownStation, sameStation, stationArea, stationParts } from './places.js';
import { referenceSpec, resolveLocal } from './references.js';

export const KEY = 'scene_atlas_v1';
const DEFAULTS = { enabled: false, locked: false, auto: true, marker:false, radius: 500, count: 6, budget: 240, trail: [], aliases:[],sendEnvironment:true };
export const radii = [250, 500, 1000, 3000, 10000, 30000];
function stateFor(ctx) {
    const raw = ctx?.chatMetadata?.[KEY] || {};
    return { ...DEFAULTS, ...raw, enabled: raw.enabled === true, locked: raw.locked === true,
        auto: raw.auto !== false, marker: raw.marker === true, radius: radii.includes(raw.radius) ? raw.radius : 500,
        sendEnvironment:raw.sendEnvironment!==false,
        aliases:Array.isArray(raw.aliases)?raw.aliases.filter(r=>valid(r?.point)&&aliasName(r?.name)).slice(0,40)
            .map(r=>({name:aliasName(r.name),point:shortPoint(r.point)})):[],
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
const shortPoint = p => ({ lat: p.lat, lon: p.lon, name: label(p.name) || pointName(p), area: label(p.area, 80),
    city:label(p.city,32),region:label(p.region,32),type:label(p.type,24),kind:label(p.kind,8),detail:label(p.detail,12) });
function shortChoices(items) {
    return Array.isArray(items) ? items.filter(p=>valid(p)&&label(p.name)).slice(0,8).map(p=>({
        ...shortPoint(p),away:Number.isFinite(p.away)&&p.away>=0?Math.round(p.away):undefined,
    })) : [];
}
function aliasName(value){
    const name=label(value,19);
    return /^[\p{L}\p{N}· -]{1,18}$/u.test(name)&&!['原地','途中','未知','这里','那里'].includes(name) ? name : '';
}

export function session(context, provider, paint) {
    let id = '', storage, state, active, task, status = '', results = [], pending = '', disposed = false;
    let searching = false, dismissed = null;
    let storyTurn = false;
    const ctx = context();
    const events = ctx.eventTypes || ctx.event_types;
    const unbind = bindSceneFormatter(ctx.messageFormatter, () => {
        const config = context().chatMetadata?.[KEY];
        return config?.marker || config?.markerUsed;
    });
    const markerAvailable = () => !!unbind && !!events.CHAT_COMPLETION_PROMPT_READY && context().mainApi === 'openai';
    const shouldMark = () => live() && state.enabled && state.auto && state.marker && !state.locked && markerAvailable();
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
    const names = () => state.aliases.map(r=>r.name);
    const aliasFor = q=>state.aliases.find(r=>r.name===q);
    function knownNames(entry,aliases) {
        const places=Array.isArray(entry?.places)?entry.places:[];
        const known=[entry?.point,...places].filter(valid).map(p=>label(p.name)).filter(s=>s.length>=2);
        return [...aliases,...known];
    }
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
        const environment=enabled && !awaiting && point ? last.environment : null;
        const facts=Array.isArray(environment?.lines)?environment.lines.filter(f=>typeof f?.text==='string').slice(0,8):[];
        const background = enabled && !awaiting && point ? summary(point, selected, state.budget,state.sendEnvironment?facts:[]) : '';
        prompt(background);
        const saved = enabled && awaiting ? shortChoices(current.choices) : [];
        const offered = !searching && !pending && !results.length && dismissed!==current && saved.length>0;
        const notice = offered ? '请确认「'+awaiting+'」的位置' : status;
        paint({ ...state, available, enabled, point, selected, background, status:notice,
            results:offered?saved:results, pending:offered?awaiting:pending, searching, awaiting,
            choiceCount:saved.length, canRestore:!!saved.length && !offered && !searching,
            pendingKey:awaiting ? [current.i,current.mark,awaiting].join('/') : '',
            markerAvailable:markerAvailable(), markerRule:shouldMark() ? TAG_RULE : '', environment,facts,
            city:cityOf(point),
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
        storyTurn = false;
        dismissed = null;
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
        previousVariable = variablePlace(storage?.variables,names());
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
        dismissed = null;
        const trail = state.trail.filter(r => r.i <= a.i && (r.i !== a.i || r.mark !== a.mark));
        const entry = { i: a.i, mark: a.mark, ...data };
        trail.push(entry);
        if (state.locked && data.point) state.pin = entry;
        state.trail = trail.slice(-24);
        save();
        render();
    }
    function write(a, point, source, places, failed = false, environment = null) {
        record(a, {source, point: shortPoint(point), places, failed, environment, reference:a.reference});
    }

    // Both sources are optional to one another. Publish partial data without delaying the other.
    async function surroundings(job,a,point,source,force=false,last=null) {
        let places=last?.places||[], failed=!last||!!last.failed, problem='',environment=null;
        if(last?.environment?.radius===Math.min(1000,state.radius)) environment=last.environment;
        const publish=()=>{if(job.valid())write(a,point,source,places,failed,environment);};
        const poi=async()=>{
            try { places=await provider.nearby(point,state.radius,job.signal,{force});failed=false; }
            catch(e){problem=(last?'刷新失败，已保留原数据。':'已保留位置。')+e.message;failed=!last||!!last.failed;}
            publish();
        };
        const geo=async()=>{
            if(!provider.environment)return;
            try{environment=await provider.environment(point,state.radius,job.signal,{force});}
            catch {environment=environment?{...environment,partial:true}:{lines:[],failed:true};}
            publish();
        };
        await Promise.all([poi(),geo()]);
        finish(job,problem||(places.length?(force?'周边已更新':''):'范围内未找到有名称的地点，可扩大范围'));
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
            await surroundings(job,a,point,source);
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
        const saved=aliasFor(q);
        if (saved) {
            if (automatic) return setPoint(saved.point,'别名 · '+saved.name,a);
            cancel();
            results=[saved.point];status='确认别名「'+saved.name+'」的位置';render();return;
        }
        const coords = !automatic && coordinates(q);
        if (coords) {
            cancel();
            results = [{ ...coords, name: pointName(coords), area: '坐标' }];
            status = '确认坐标后设为当前位置';
            render();
            return;
        }
        const current = row(), origin = lastConfirmed()?.point;
        const station=stationParts(q);
        const query=station?.base||q;
        const area=stationArea(q);
        if (area && !knownStation(current?.point)) {
            cancel();
            status='请先确认车站，再选择出入口';
            if (!automatic) {pending=q;render();}
            else if (!current?.awaiting) record(a,{awaiting:q,source:a.source||'剧情'});
            else render();
            return;
        }
        if (area || (automatic && sameStation(current?.point,station))) {
            const point={...current.point,detail:area?q:station.detail || current.point.detail};
            if (!automatic) {cancel();results=[point];pending=q;render();return;}
            if (!current.failed && point.detail===current.point.detail) return;
            if (current.failed) return setPoint(point,a.source||'剧情',a);
            cancel();
            write(a,point,a.source||'剧情',current.places,false,current.environment);
            return;
        }
        if (automatic || referenceSpec(q)) {
            const chat=context().chat;
            const before=automatic?a.i:chat.length;
            const history=state.trail.filter(r=>r.point && r.i<before && matches(chat,r)).reverse().map(r=>r.point);
            const previous=chat.slice(Math.max(current?.i??0,0,before-4),before).findLast(m=>!m.is_system && !m.is_user);
            const local=resolveLocal(q,current,history,previous,state.radius);
            if (local) {
                cancel();
                if (automatic && local.point) {
                    if (current?.point?.name===local.point.name && current.point.lat===local.point.lat && current.point.lon===local.point.lon) {render();return;}
                    return setPoint(local.point,'剧情 · '+q,{...a,reference:referenceSpec(q)?q:undefined});
                }
                const choices=shortChoices(local.point?[local.point]:local.choices);
                status=choices.length?'请确认「'+q+'」的位置':'无法确认「'+q+'」，请搜索具体地名或点地图';
                if (automatic) record(a,{awaiting:q,choices,source:'剧情'});
                else { results=choices;pending=q;render(); }
                return;
            }
        }
        if (automatic) record(a, { awaiting: q });
        const job = start(a, automatic ? '正在核对「' + q + '」…' : '正在搜索…');
        try {
            const choices = await provider.search(query, job.signal, origin);
            if (!job.valid()) return;
            const { auto, candidates } = rankMatches(query, choices, origin);
            const withDetail=p=>station?.detail && sameStation(p,station)?{...p,detail:station.detail}:p;
            if (automatic && auto && !state.locked && state.auto) return setPoint(withDetail(auto), a.source || '剧情', a);
            const options=shortChoices(candidates.map(withDetail));
            if (automatic) record(a,{awaiting:q,choices:options,source:a.source||'剧情'});
            else { results=options;pending=q; }
            finish(job, options.length ? '请确认「' + q + '」的位置' : '没找到「' + q + '」，可换用当地名称或点地图');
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
        const savedNames=names();
        const chatValue = variablePlace(storage.variables,savedNames);
        const field = supplied || messagePlace(chat[i],savedNames) || (previousVariable !== chatValue ? chatValue : '');
        previousVariable = chatValue;
        if (!force && previous?.i === i && previous.mark === a.mark && (!field || previous.source === '手动')) return;
        const tag = !field && state.marker ? sceneResult(chat[i],savedNames) : null;
        if (tag?.stay || (tag?.waiting==='未知' && previous?.awaiting)) return;
        const prose = !field && !tag ? detectScene(chat[i],context().name1,knownNames(previous,savedNames)) : '';
        if (tag?.waiting || prose==='途中') {
            cancel();
            record(a,{awaiting:tag?.waiting||'途中',source:tag?'回合标记':'剧情'});
            return;
        }
        // Ordinary prose must not override unresolved player input.
        if (!force && previous?.awaiting && chat[previous.i]?.is_user && !chat[i]?.is_user && !field) {
            const last=lastConfirmed()?.point;
            if (!tag?.name || tag.name===last?.name || sameStation(last,stationParts(tag.name))) return;
        }
        const name = field || tag?.name || prose;
        if (!force && previous?.awaiting===name && (previous.choices?.length || active?.query===name)) return;
        if (previous?.reference && previous.reference===name &&
            (previous.i===i || (!chat[i]?.is_user && previous.i===i-1))) return;
        const saved = aliasFor(name);
        const same = saved ? previous?.point?.lat===saved.point.lat && previous?.point?.lon===saved.point.lon : previous?.point?.name === name;
        if (!name || (same && !previous.failed)) return;
        if (active?.query === name && active.i === a.i && active.mark === a.mark) return;
        if (!force && previous?.awaiting === name && previous.i === i && previous.mark === a.mark) return;
        return search(name, true, { ...a, automatic: true, query: name, source: field ? '变量' : tag ? '回合标记' : '剧情' });
    }
    function scan() {
        if (!ready() || state.locked || !state.auto) return;
        const { chat, name1 } = context();
        const savedNames=names();
        const field = messagePlace(chat.at(-1),savedNames) || variablePlace(storage.variables,savedNames);
        if (field) return follow(chat.length - 1, true, field);
        const known=knownNames(row(),savedNames);
        for (let i = chat.length - 1; i >= Math.max(0, chat.length - 6); i--) {
            if (messagePlace(chat[i],savedNames) || (state.marker && sceneResult(chat[i],savedNames)) || detectScene(chat[i], name1,known)) return follow(i, true);
        }
        cancel();
        status = '最近对话没有明确位置，请搜索地名或点地图';
        render();
    }
    async function refresh(force = true) {
        if (!ready() || searching) return;
        const last = row();
        if (!last?.point) return;
        const a = state.locked ? anchor(context().chat) : { i:last.i,mark:last.mark,reference:last.reference };
        const job = start(a, '正在刷新周边…');
        await surroundings(job,a,last.point,last.source,force,last);
    }
    function keepPrevious() {
        if (!ready() || !row()?.awaiting) return;
        const last = lastConfirmed();
        if (!last) return;
        cancel();
        write(anchor(context().chat), last.point, '手动', last.places, last.failed,last.environment);
    }
    function addAlias(value){
        if(!ready()||!row()?.point)return '请先确认当前位置';
        const name=aliasName(value);
        if(!name)return '请用 1 到 18 个字、字母或数字命名，避开状态词';
        if(aliasFor(name))return '该别名已存在。要更换位置，请先移除旧别名。';
        if(state.aliases.length>=40)return '已保存 40 个别名，请先移除不用的地点';
        state.aliases=[...state.aliases,{name,point:shortPoint(row().point)}];
        save();render();return '';
    }
    function removeAlias(name){
        if(!ready())return;
        state.aliases=state.aliases.filter(r=>r.name!==name);
        save();render();
    }
    function set(key, value) {
        if (!live() || !['enabled','locked','auto','marker','radius','count','budget','sendEnvironment'].includes(key)) return;
        if (key === 'marker' && value && !markerAvailable()) return;
        if (key !== 'enabled' && key !== 'auto' && !state.enabled) return;
        if (key === 'locked') {
            const current = row();
            if (value && !current?.point) return;
            state.pin = value ? current : null;
        }
        if (['enabled','auto','marker','locked','radius'].includes(key)) cancel();
        state[key] = value;
        state = stateFor({ chatMetadata: { [KEY]: state } });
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

    function on(key, fn) {
        if (!events[key]) return;
        ctx.eventSource.on(events[key], fn);
        hooks.push(() => ctx.eventSource.removeListener(events[key], fn));
    }
    on('CHAT_CHANGED', load);
    on('APP_READY', load);
    on('GENERATION_AFTER_COMMANDS', (type, opts, dryRun) => {
        if (dryRun) return;
        storyTurn = false;
        if (!ready()) return;
        storyTurn = [undefined,'','normal','regenerate','swipe','continue'].includes(type) && !opts?.quiet_prompt;
        render();
    });
    on('CHAT_COMPLETION_PROMPT_READY', data => {
        if (!live() || data?.dryRun || !(state.markerUsed || (state.enabled && state.marker))) return;
        const request = storyTurn && shouldMark();
        prepareScenePrompt(data,request);
        if (request && !state.markerUsed) {state.markerUsed=true;save();}
    });
    on('GENERATION_ENDED', () => {storyTurn = false;});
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
            if (event==='MESSAGE_SWIPED' || event==='MESSAGE_EDITED') {
                dismissed=null;
                if (!active || !matches(chat,active)) cancel();
            }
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
    on('GENERATION_STOPPED', () => { storyTurn=false; cancel(); render(); });
    load();
    return {
        set, scan, clear, refresh, search, setPoint, keepPrevious,addAlias,removeAlias,
        dismiss() { cancel(); dismissed=row(); render(); },
        restoreChoices() { if (ready() && !searching) { cancel(); dismissed=null;render(); } },
        dispose() {
            disposed = true;
            unbind?.();
            cancel();
            for (const off of hooks) off();
            provider.clear();
            prompt('');
        },
    };
}
