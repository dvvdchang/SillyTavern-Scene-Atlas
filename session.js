import { clamp, coordinateKey, label, pointName, relative, selectNearby, summary, valid, coordinates } from './geo.js';
import { detectScene, possibleArrival, rankMatches, messagePlace, variablePlace, sceneResult } from './locate.js';
import { bindSceneFormatter, prepareScenePrompt, TAG_RULE } from './scene-tag.js';
import { cityOf, knownStation, sameStation, stationArea, stationParts } from './places.js';
import { referenceSpec, resolveLocal } from './references.js';
import { compactXY, knownPlaces, mapId, nearbyWorld, pointIn, ranges, revealedPoint, validXY, worldMatches, worldSummary } from './world.js';
import { isPoint, maxEvents, routeFor, samePoint, travelLog, tripHint, tripRecord } from './journey.js';

import { chatWriter } from './writer.js';

export const KEY = 'scene_atlas_v1';
const DEFAULTS = { enabled: false, locked: false, auto: true, marker:false, radius: 500, count: 6, budget: 240, trail: [], aliases:[],sendEnvironment:true };
export const radii = [250, 500, 1000, 3000, 10000, 30000];
function stateFor(raw={},local=false) {
    const check=local?validXY:valid,compact=local?compactXY:shortPoint;
    const trail=Array.isArray(raw.trail) ? raw.trail.filter(r => check(r?.point) || label(r?.awaiting)).slice(-24) : [];
    // Old versions stored the last 24 anchors. Keep those visits on first upgrade.
    const log=Array.isArray(raw.log)?raw.log.filter(r=>Number.isInteger(r?.i) && typeof r.mark==='string' &&
        (check(r.point)||r.plan===null||check(r.plan?.to))).slice(-maxEvents)
        :trail.filter(r=>check(r.point)).map(({i,mark,point})=>({i,mark,point:compact(point)}));
    return { ...DEFAULTS, ...raw, enabled: raw.enabled === true, locked: raw.locked === true,
        auto: raw.auto !== false, marker: raw.marker === true, radius: radii.includes(raw.radius) ? raw.radius : 500,
        range:ranges.includes(raw.range)?raw.range:0.35, fog:raw.fog===true, tracks:raw.tracks!==false,sendTrip:raw.sendTrip===true,
        sendEnvironment:raw.sendEnvironment!==false,
        infoWater:raw.infoWater!==false,infoRoads:raw.infoRoads!==false,infoLand:raw.infoLand!==false,infoTerrain:raw.infoTerrain!==false,
        aliases:Array.isArray(raw.aliases)?raw.aliases.filter(r=>check(r?.point)&&aliasName(r?.name)).slice(0,40)
            .map(r=>({name:aliasName(r.name),point:compact(r.point)})):[],
        count: clamp(Math.round(raw.count) || 6, 1, 12), budget: clamp(Math.round(raw.budget) || 240, 120, 500),
        pin: raw.locked === true && check(raw.pin?.point) ? raw.pin : null, trail,log };
}

function identity(ctx) {
    const id = ctx.getCurrentChatId?.() ?? ctx.chatId;
    // ST temporarily changes characterId for each speaker in a group turn.
    const person=ctx.groupId==null ? ctx.characterId??null : null;
    return id != null && id !== '' && ctx.chatMetadata && Array.isArray(ctx.chat)
        ? JSON.stringify([ctx.groupId??null, person, id]) : '';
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

export function session(context, provider, paint, library) {
    let profiles=new Map(), worldId='', world=null, loading=false, epoch=0, restoring=null;
    const mapWaiters=new Set();
    // Access to the additional elevation provider must be opted into locally.
    // A shared or imported chat cannot enable new network traffic.
    const elevationChats=new Set();
    const wantsRelief=()=>!worldId && elevationChats.has(id) && !!provider.relief;
    const local=()=>Boolean(worldId);
    const compact=p=>local()?compactXY(p):shortPoint(p);
    let id = '', storage, state, active, task, status = '', results = [], pending = '', disposed = false;
    let searching = false, dismissed = null, dirty=false;
    let storyTurn = false;
    const ctx = context();
    const events = ctx.eventTypes || ctx.event_types;
    const unbind = bindSceneFormatter(ctx.messageFormatter, () => {
        const config = context().chatMetadata?.[KEY];
        return config?.marker || config?.markerUsed || config?.atlas?.markerUsed;
    });
    const markerAvailable = () => !!unbind && !!events.CHAT_COMPLETION_PROMPT_READY && context().mainApi === 'openai';
    const shouldMark = () => live() && (!local()||!!world) && state.enabled && state.auto && state.marker && !state.locked && markerAvailable();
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
    const names = () => [...state.aliases.map(r=>r.name),...(world?.places.flatMap(p=>[p.name,...p.aliases])??[])];
    const aliasFor = q=>state.aliases.find(r=>r.name===q);
    function knownNames(entry,aliases) {
        const places=Array.isArray(entry?.places)?entry.places:[];
        const known=[entry?.point,...places].filter(valid).map(p=>label(p.name)).filter(s=>s.length>=2);
        return [...aliases,...known];
    }
    const prompt = text => context().setExtensionPrompt(KEY, text, 1, 1, false, 0);

    function itinerary() {
        const chat=context().chat;
        const journey=travelLog(state.log.filter(r=>matches(chat,r)),world);
        const visible=world?knownPlaces(world,journey.visited,state.fog):[];
        const plan=journey.plan, from=pointIn(world,lastConfirmed()?.point);
        const route=plan && (!world || !plan.to.id || visible.some(p=>p.id===plan.to.id)) ?
            routeFor(world,from,plan.to,plan.mode,plan.speed,visible,plan.direct):null;
        return {journey,visible,route,moving:Boolean(route&&plan.started)};
    }
    function render() {
        if (disposed) return;
        const ctx = context(), available = !!live();
        const missing=local() && !world && !loading;
        const enabled=available && state.enabled && (!local()||!!world);
        const current=available && (!local()||world)?row():undefined;
        const {journey,visible,route,moving}=available && (!local()||world) ? itinerary() :
            {journey:travelLog([],null),visible:[],route:null,moving:false};
        const awaiting=label(current?.awaiting)||(moving?'途中':'');
        const last=awaiting?lastConfirmed():current;
        const point=world?revealedPoint(world,pointIn(world,last?.point),visible):local()?undefined:last?.point;
        const story=ctx.chat?.slice(-3).filter(m=>!m.is_system)??[];
        const atPoint=enabled && !awaiting && point;
        const selected=!atPoint?[]:world?nearbyWorld(world,point,visible,state.range,state.count,story)
            :Array.isArray(last.places)?selectNearby(point,last.places,state.radius,state.count,story):[];
        const environment=atPoint && !world ? last.environment : null;
        const facts=Array.isArray(environment?.lines)?environment.lines.filter(f=>typeof f?.text==='string').slice(0,20):[];
        const relief=wantsRelief() && environment?.relief || null;
        const links=environment?.links;
        let background='';
        const share=enabled && route && state.sendTrip;
        if (atPoint && world) {
            const stops=share && route.authored?new Set(route.legs.map(l=>l.to.id)):null;
            let hint='';
            if(share) {
                // Prefer the first nearby result over extra itinerary detail.
                for (const n of [1,0]) {
                    const minimum=worldSummary(world,point,selected.slice(0,n),state.budget,false,state.fog,stops).length;
                    hint=tripHint(route,false,Math.min(135,state.budget-minimum-1),journey.plan?.transfer);
                    if(hint)break;
                }
            }
            const remaining=state.budget-(hint?hint.length+1:0);
            background=worldSummary(world,point,selected,remaining,state.sendEnvironment,state.fog,hint?stops:null);
            if(hint) background+='\n'+hint;
        } else if (atPoint) {
            const opts={infoWater:state.infoWater,infoLand:state.infoLand,infoRoads:state.infoRoads,
                infoTerrain:state.infoTerrain,sendEnvironment:state.sendEnvironment,links,relief};
            background=summary(point,selected,state.budget,facts,opts);
            const hint=share?tripHint(route,false,Math.min(105,state.budget-60)):'';
            if (hint) {
                const lines=background.split('\n');
                while(lines.length>2 && lines.join('\n').length+1+hint.length>state.budget)lines.pop();
                if(lines.join('\n').length+1+hint.length<=state.budget)background=[...lines,hint].join('\n');
            }
        } else if(share && awaiting==='途中') {
            background=tripHint(route,true,state.budget);
        }
        prompt(background);
        const saved=enabled && awaiting && !moving ? choicesFor(current?.choices,visible) : [];
        const offered = !searching && !pending && !results.length && dismissed!==current && saved.length>0;
        const notice = offered ? (current.indirect?'回复未标明终点，可能已到「'+awaiting+'」。请确认。':'请确认「'+awaiting+'」的位置') : status;
        paint({ ...state, available, enabled, point, selected, background, status:notice,dirty,
            local:local(),worldId,world,loading,missing,journey,visible,route,moving,chatKey:id,
            elevation:wantsRelief(),relief,links,
            results:offered?saved:results, pending:offered?awaiting:pending, searching, awaiting,
            choiceCount:saved.length, canRestore:!!saved.length && !offered && !searching,
            pendingKey:awaiting ? [current.i,current.mark,awaiting].join('/') : '',
            markerAvailable:markerAvailable(), markerRule:shouldMark() ? TAG_RULE : '', environment,facts,
            city:cityOf(point),
            source: last?.source, failed: last?.failed, title: available ? String(ctx.name2 || '当前聊天') : '请先打开聊天' });
    }

    function choicesFor(items,visible) {
        if (!world) return shortChoices(items);
        return (Array.isArray(items)?items:[]).filter(p=>validXY(p) && (!p.id||visible.some(v=>v.id===p.id)))
            .slice(0,8).map(p=>pointIn(world,p));
    }
    const writer=chatWriter(context);
    let saveTimer,writing=null,revision=0;
    function save() {
        if (!live()) return;
        profiles.set(worldId,{...state});
        const online={...profiles.get('')};
        if (profiles.size>1 || local()) {
            online.atlas={active:worldId,onlineEnabled:online.enabled===true,
                markerUsed:[...profiles.values()].some(p=>p.markerUsed||p.marker),
                worlds:Object.fromEntries([...profiles].filter(([k])=>mapId(k)))};
            // An older build must never try to interpret a world point as Earth.
            if(local())online.enabled=false;
        }
        storage[KEY] = online;
        dirty=true;
        ++revision;
        if(writer.schedule())scheduleWrite(1000);
    }
    function scheduleWrite(delay){
        clearTimeout(saveTimer);
        const ticket=epoch;
        saveTimer=setTimeout(()=>{if(ticket===epoch&&live())void flush()},delay);
        saveTimer.unref?.();
    }
    function stopWriting(){
        clearTimeout(saveTimer);
        ++revision;
        writing=null;
    }
    async function flush() {
        if(!dirty||!live())return;
        if(writing)return writing;
        clearTimeout(saveTimer);
        const ticket=epoch,sequence=revision;
        const fresh=()=>ticket===epoch&&sequence===revision&&live();
        const next=writer.write(fresh);
        writing=next;
        try{
            const result=await next;
            if(!fresh())return;
            if(result==='saved')dirty=false;
            else if(result==='busy')scheduleWrite(450);
            else if(result==='unavailable'){
                dirty=false;
                status='未找到可核对的酒馆保存接口，地图设置将随聊天正常保存。';
                render();
            }
        }catch{
            if(!fresh())return;
            status='酒馆暂未保存，请稍后再试。';
            dirty=false;
            render();
        }finally{
            if(writing===next){
                writing=null;
                if(ticket===epoch&&sequence!==revision&&dirty&&live())scheduleWrite(100);
            }
        }
    }
    function cancel() {
        task?.abort();
        task = null;
        active = null;
        searching = false;
        status = pending = '';
        results = [];
    }
    function releaseWaiters() {
        for(const done of mapWaiters) done();
        restoring=null;
    }
    function load() {
        stopWriting();
        releaseWaiters();
        cancel();
        dirty=false;
        storyTurn = false;
        dismissed = null;
        prompt('');
        provider.clear();
        const ctx = context();
        id = identity(ctx);
        storage = ctx.chatMetadata;
        const {atlas,...online}=storage?.[KEY]||{};
        worldId=mapId(atlas?.active)?atlas.active:'';
        world=null;
        const ticket=++epoch;
        loading=local();
        if(local())online.enabled=atlas.onlineEnabled===true;
        profiles=new Map([['',online],...Object.entries(atlas?.worlds||{}).filter(([k,v])=>mapId(k)&&v&&typeof v==='object')]);
        state=stateFor(profiles.get(worldId),local());
        if(local())restoring=restoreWorld(ticket);
        // Migrate pre-0.2 locks without consulting another chat's history.
        if (state.locked && !state.pin) {
            state.pin = lastConfirmed() ?? null;
            state.locked = Boolean(state.pin);
            save();
        }
        previousVariable = variablePlace(storage?.variables,names());
        render();
    }
    async function restoreWorld(ticket) {
        let restored;
        try {restored=await library?.get(worldId);} catch { /* Keep the chat offline if storage is unavailable. */ }
        if(ticket!==epoch || !live())return;
        loading=false;
        if(restored?.id===worldId)world=restored;
        previousVariable=variablePlace(storage?.variables,names());
        render();
    }
    function useWorld(next) {
        if(!live() || (next && !mapId(next.id)))return;
        ++epoch;
        releaseWaiters();
        cancel();
        dismissed=null;
        provider.clear();
        save();
        world=next||null;
        worldId=world?.id||'';
        loading=false;
        const saved=profiles.get(worldId);
        state=stateFor(saved||{enabled:true,auto:state.auto,marker:state.marker,budget:state.budget,count:state.count},local());
        if (world) state.enabled=true;
        previousVariable=variablePlace(storage?.variables,names());
        save();render();
        if(world && !saved && state.auto && world.places.length) void scan(true);
    }
    function ready() {
        if (disposed) return false;
        if (!live()) load();
        return live() && state.enabled && (!local()||!!world);
    }
    async function afterRestore() {
        if (!loading || !state.enabled || !restoring) return false;
        const ticket=epoch;
        await new Promise(resolve=>{
            const done=()=>{clearTimeout(timer);mapWaiters.delete(done);resolve();};
            const timer=setTimeout(done,650);
            mapWaiters.add(done);
            restoring.then(done,done);
        });
        return ticket===epoch && live() && state.enabled && !!world;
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
    function remember(a,data) {
        const log=state.log.filter(r=>r.i<=a.i);
        const last=log.at(-1);
        if (data.plan && !data.plan.started && last?.plan && !last.plan.started &&
            last.i===a.i && last.mark===a.mark) log.pop();
        log.push({i:a.i,mark:a.mark,...data});
        state.log=log.slice(-maxEvents);
    }
    function plan(to,mode='步行',speed=null,direct=false) {
        if (!ready() || state.locked || row()?.awaiting || !isPoint(to,world))return;
        const from=row()?.point;
        if(!from || samePoint(from,to,world))return;
        const {visible,moving}=itinerary();
        if (moving || (world&&to.id&&!visible.some(p=>p.id===to.id))) return;
        cancel();
        remember(anchor(context().chat),{plan:{to:compact(to),mode,speed,direct,started:false}});
        save();render();
    }
    function startPlan(a,route,journey) {
        remember(a,{plan:{...journey.plan,to:compact(route.to),started:true,estimate:tripRecord(route)}});
    }
    function followDeparture(a,target) {
        const {route,journey,moving}=itinerary();
        if (!route)return;
        if (world && target) {
            const stops=route.authored?route.legs.map(leg=>leg.to):[route.to];
            const named=worldMatches(world,target,stops);
            const alias=aliasFor(target)?.point;
            if (!named.length && !stops.some(p=>samePoint(p,alias,world))) {
                // The player explicitly boarded for a different destination.
                // Reverting this message will also restore the previous plan.
                remember(a,{plan:null});
                status='本次去向与计划不同，已暂停原行程。';
                return;
            }
        }
        if(!moving)startPlan(a,route,journey);
    }
    function depart() {
        if (!ready() || state.locked || searching || row()?.awaiting)return;
        const {route,journey,moving}=itinerary();
        if(!route || moving)return;
        cancel();
        startPlan(anchor(context().chat),route,journey);
        save();render();
    }
    function cancelPlan() {
        if(!ready())return;
        remember(anchor(context().chat),{plan:null});
        save();render();
    }
    function arrive() {
        if (!ready() || state.locked || searching)return;
        const {route}=itinerary();
        if(route)return setPoint(route.to,'行旅抵达');
    }
    function record(a, data) {
        dismissed = null;
        const trail = state.trail.filter(r => r.i <= a.i && (r.i !== a.i || r.mark !== a.mark));
        const entry = { i: a.i, mark: a.mark, ...data };
        if(data.point && !a.refresh) {
            const last=state.log.findLast(r=>r.point && r.i<=a.i && matches(context().chat,r));
            if(!samePoint(last?.point,data.point,world)) remember(a,{point:compact(data.point)});
            else if(last.i===a.i && last.mark===a.mark)last.point=compact(data.point);
        }
        trail.push(entry);
        if (state.locked && data.point) state.pin = entry;
        state.trail = trail.slice(-24);
        save();
        render();
    }
    function write(a, point, source, places, failed = false, environment = null) {
        record(a, {source, point:compact(point), places, failed, environment, reference:a.reference});
    }

    // Both sources are optional to one another. Publish partial data without delaying the other.
    async function surroundings(job,a,point,source,force=false,last=null) {
        let places=last?.places||[], failed=!last||!!last.failed, problem='',environment=null;
        if(last?.environment?.radius===Math.min(1000,state.radius)) environment=last.environment;
        let relate,heights,relief=environment?.relief,measured,links=environment?.links;
        const publish=()=>{
            if(!job.valid())return;
            if(measured!==places) {
                measured=places;
                if(relate)links=relate(places);
                if(heights?.profile) {
                    links={...links};
                    for (const p of places) {
                        if(!valid(p)||relative(point,p).distance>Math.min(1000,state.radius))continue;
                        const height=heights.heightAt?.(p);
                        if(!Number.isFinite(height))continue;
                        const rise=height-heights.profile.center;
                        if(Math.abs(rise)<25)continue;
                        const k=coordinateKey(p);
                        links[k]={...links[k],rise};
                    }
                }
            }
            const current=environment||relief?{...environment,radius:Math.min(1000,state.radius),links,relief}:null;
            write(a,point,source,places,failed,current);
        };
        const address=async()=>{
            if(!provider.reverse || !(point.area==='坐标'||point.name===pointName(point)))return;
            try{
                const nearby=await provider.reverse(point,job.signal);
                if(nearby?.name && valid(nearby))point={...shortPoint(nearby),lat:point.lat,lon:point.lon};
            }catch { /* Keep the exact coordinates. */ }
            publish();
        };
        const poi=async()=>{
            try { places=await provider.nearby(point,state.radius,job.signal,{force});failed=false; }
            catch(e){problem=(last?'刷新失败，已保留原数据。':'已保留位置。')+e.message;failed=!last||!!last.failed;}
            publish();
        };
        const geo=async()=>{
            if(!provider.environment)return;
            try{
                const {relate:compute,...data}=await provider.environment(point,state.radius,job.signal,{force});
                environment=data;
                relate=compute;
                measured=null;
            }
            catch {environment=environment?{...environment,partial:true}:{lines:[],failed:true};}
            publish();
        };
        const sample=async()=>{
            if(!wantsRelief())return;
            try{
                heights=await provider.relief(point,state.radius,job.signal,{force});
                relief=heights.profile;measured=null;
            }catch{relief=relief?.center!=null?{...relief,partial:true,stale:true}:{failed:true};}
            publish();
        };
        await Promise.all([poi(),geo(),sample(),address()]);
        finish(job,problem||(places.length?(force?'周边已更新':''):'范围内未找到有名称的地点，可扩大范围'));
    }

    async function setPoint(p, source = '手动', a) {
        if (!ready() || !isPoint(p,world)) return;
        a ??= anchor(context().chat);
        if (world) {
            cancel();
            const here=pointIn(world,p);
            write(a,here,source,[]);
            return;
        }
        const job = start(a, '正在获取周边…');
        const point = shortPoint(p);
        // Commit the new anchor first. Never mix old nearby data into the new scene.
        write(a, point, source, [], true);
        try {
            await surroundings(job,a,point,source);
        } catch (error) {
            if (job.valid()) {
                write(a, point, source, [], true);
                finish(job, '已保留位置。' + error.message);
            }
        }
    }

    function localSearch(q,automatic,a) {
        const current=row(), chat=context().chat;
        const {visible,journey}=itinerary();
        const before=automatic?a.i:chat.length;
        const previous=chat.slice(Math.max(current?.i??0,before-4,0),before).findLast(m=>!m.is_system&&!m.is_user);
        const found=worldMatches(world,q,automatic?world.places:visible,!automatic);
        const ref=automatic && !found.length && referenceSpec(q);
        const resolved=ref?resolveLocal(q,current,journey.stops.map(s=>s.point).reverse(),previous,0,visible):null;
        const point=found.length===1?found[0]:resolved?.point;
        cancel();
        if(automatic && point) return setPoint(point,a.source||'剧情',{...a,reference:ref?q:undefined});
        const choices=(resolved?.choices??found).filter(p=>visible.some(v=>v.id===p.id)).slice(0,8);
        status=choices.length?'请确认「'+q+'」的位置':'当前地图没有可选的「'+q+'」，请在图上选点';
        if(automatic) record(a,{awaiting:q,choices:choices.map(compactXY),source:a.source||'剧情'});
        else {results=choices;pending=q;render();}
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
        if (world) return localSearch(q,automatic,a);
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
        let transitTarget;
        const prose = !field && (!tag || tag.waiting==='途中') ?
            detectScene(chat[i],context().name1,knownNames(previous,savedNames),value=>{transitTarget=value}) : '';
        if (tag?.waiting || prose==='途中') {
            cancel();
            if(prose==='途中')followDeparture(a,transitTarget);
            record(a,{awaiting:tag?.waiting||'途中',source:tag?'回合标记':'剧情'});
            return;
        }
        // Ordinary prose must not override unresolved player input.
        if (!force && previous?.awaiting && chat[previous.i]?.is_user && !chat[i]?.is_user && !field) {
            const last=lastConfirmed()?.point;
            if (!tag?.name || tag.name===last?.name || sameStation(last,stationParts(tag.name))) return;
        }
        const name = field || tag?.name || prose;
        if(!name && !tag && state.marker && !world && !chat[i]?.is_user && chat[i-1]?.is_user
            && previous?.point && Array.isArray(previous.places) && !itinerary().moving) {
            const target=selectNearby(previous.point,previous.places,state.radius,1,[chat[i-1]])[0];
            if(target?.focus && possibleArrival(chat[i-1],chat[i],context().name1,target.name)) {
                cancel();
                record(a,{awaiting:target.name,source:'待核实',indirect:true,choices:[shortPoint(target)]});
                return;
            }
        }
        if (!force && previous?.awaiting===name && (previous.choices?.length || active?.query===name)) return;
        if (previous?.reference && previous.reference===name &&
            (previous.i===i || (!chat[i]?.is_user && previous.i===i-1))) return;
        const saved = aliasFor(name);
        const same = saved ? samePoint(previous?.point,saved.point,world) : previous?.point?.name === name;
        if (!name || (same && !previous.failed)) return;
        if (active?.query === name && active.i === a.i && active.mark === a.mark) return;
        if (!force && previous?.awaiting === name && previous.i === i && previous.mark === a.mark) return;
        return search(name, true, { ...a, automatic: true, query: name, source: field ? '变量' : tag ? '回合标记' : '剧情' });
    }
    function scan(knownOnly=false) {
        if (!ready() || state.locked || !state.auto) return;
        const { chat, name1 } = context();
        const savedNames=names();
        const field = messagePlace(chat.at(-1),savedNames) || variablePlace(storage.variables,savedNames);
        const permitted=value=>!knownOnly || (world && worldMatches(world,value).length>0);
        if (field && permitted(field)) return follow(chat.length - 1, true, field);
        const known=knownNames(row(),savedNames);
        for (let i = chat.length - 1; i >= Math.max(0, chat.length - 6); i--) {
            const tag=state.marker && sceneResult(chat[i],savedNames);
            const value=messagePlace(chat[i],savedNames) || tag?.name || tag?.waiting || (!tag && detectScene(chat[i],name1,known));
            if (value) {
                if (permitted(value)) return follow(i,true);
                return;
            }
        }
        if(knownOnly)return;
        cancel();
        status = '最近对话没有明确位置，请搜索地名或点地图';
        render();
    }
    async function refresh(force = true) {
        if (!ready() || searching) return;
        if (world) {render();return;}
        const last = row();
        if (!last?.point) return;
        const a = state.locked ? anchor(context().chat) : { i:last.i,mark:last.mark,reference:last.reference };
        a.refresh=true;
        const job = start(a, '正在刷新周边…');
        await surroundings(job,a,last.point,last.source,force,last);
    }
    function keepPrevious() {
        if(!ready())return;
        if (itinerary().moving) cancelPlan();
        if (!row()?.awaiting) return;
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
        state.aliases=[...state.aliases,{name,point:compact(row().point)}];
        save();render();return '';
    }
    function removeAlias(name){
        if(!ready())return;
        state.aliases=state.aliases.filter(r=>r.name!==name);
        save();render();
    }
    function set(key, value) {
        if (!live() || !['enabled','locked','auto','marker','radius','count','budget','sendEnvironment','range','fog','tracks','sendTrip','elevation','infoWater','infoRoads','infoLand','infoTerrain'].includes(key)) return;
        if (key === 'marker' && value && !markerAvailable()) return;
        if (key !== 'enabled' && key !== 'auto' && !state.enabled) return;
        if (key==='fog' && itinerary().moving) return;
        if (key==='elevation') {
            if(local() || !provider.relief || searching)return;
            if(value)elevationChats.add(id);else elevationChats.delete(id);
            render();
            if(value && row()?.point && !itinerary().moving)return refresh(false);
            return;
        }
        if (key === 'locked') {
            const current = row();
            if (value && (!current?.point || itinerary().moving)) return;
            state.pin = value ? current : null;
        }
        if (['enabled','auto','marker','locked','radius','fog'].includes(key)) cancel();
        state[key] = value;
        state = stateFor(state,local());
        if (!state.enabled) provider.clear();
        save();
        render();
        // Switching back to an empty Earth profile must not send the last
        // fictional scene to the geocoder as part of enabling the map.
        if (key === 'enabled' && value && !row()) {
            if (!world && profiles.size>1) {
                status='请选择现实地点，或点「识别剧情」查询最近的地名';
                render();return;
            }
            return scan(!!world);
        }
        if (key === 'radius') return refresh(false);
    }
    function clear() {
        if (!live()) return;
        cancel();
        state.trail = [];
        state.log = [];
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
    on('GENERATION_AFTER_COMMANDS', async (type, opts, dryRun) => {
        if (dryRun) return;
        storyTurn = false;
        if (!ready() && !await afterRestore()) return;
        storyTurn = [undefined,'','normal','regenerate','swipe','continue'].includes(type) && !opts?.quiet_prompt;
        render();
    });
    on('CHAT_COMPLETION_PROMPT_READY', data => {
        if (!live() || data?.dryRun || !(state.markerUsed || storage?.[KEY]?.atlas?.markerUsed || (state.enabled && state.marker))) return;
        const request = storyTurn && shouldMark();
        prepareScenePrompt(data,request);
        if (request && !state.markerUsed) {state.markerUsed=true;save();}
    });
    on('GENERATION_ENDED', () => {storyTurn = false;});
    on('MESSAGE_SENT', async i => {
        if (!ready() && !await afterRestore()) return;
        const update = follow(i);
        // Bound additional wait on the user's send. Late results apply on the next turn.
        if (update) {
            let timer;
            try { await Promise.race([update, new Promise(resolve => { timer = setTimeout(resolve, 1800); })]); }
            finally { clearTimeout(timer); }
        }
    });
    for (const event of ['MESSAGE_RECEIVED','MESSAGE_EDITED','MESSAGE_UPDATED','MESSAGE_SWIPED']) {
        on(event, async i => {
            if (!ready() && !await afterRestore()) return;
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
        state.log = state.log.filter(r => r.i < context().chat.length);
        save();
        render();
    });
    on('GENERATION_STOPPED', () => { storyTurn=false; cancel(); render(); });
    load();
    return {
        set, scan, clear, refresh, search, setPoint, keepPrevious,addAlias,removeAlias,
        useWorld,plan,depart,arrive,cancelPlan,flush,
        dismiss() { cancel(); dismissed=row(); render(); },
        restoreChoices() { if (ready() && !searching) { cancel(); dismissed=null;render(); } },
        dispose() {
            disposed = true;
            stopWriting();
            ++epoch;
            elevationChats.clear();
            releaseWaiters();
            unbind?.();
            cancel();
            for (const off of hooks) off();
            provider.clear();
            prompt('');
        },
    };
}
