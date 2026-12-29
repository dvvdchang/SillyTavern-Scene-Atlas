import { clamp, coordinateKey, label, pointName, relative, selectNearby, summary, valid, coordinates } from './geo.js';
import { cardLabel, canSuggest, detectScene, possibleArrival, rankMatches, messagePlace, variablePlace, sceneResult } from './locate.js';
import { caps, contextPoint, exposed, selectContext, planTurn, spatialHint } from './survey.js';
import { crossingLines } from './crossings.js';
import { isRelevant, matchesGoal, planFor } from './intent.js';
import { bindSceneFormatter, prepareScenePrompt, readSceneRecord, TAG_RULE } from './scene-tag.js';
import { analysisBody, analysisSources, recoveryInput, requestRecovery } from './recovery.js';
import { needsReview, changeSet, mergedUpdate, collectReports, editReport, loadReports, reportedPosition, reportLimit, reportLines, reportSignals, UPDATE_RULE } from './updates.js';
import { cityOf, knownStation, sameStation, stationArea, stationParts } from './places.js';
import { proposedChoice, referenceSpec, resolveLocal } from './references.js';
import { arrivalFromProse, revisitTarget } from './continuity.js';
import { accessNote, compactXY, knownPlaces, mapId, mapOffset, nearbyWorld, pointIn, ranges, revealedPoint, validXY, worldMatches, worldSummary } from './world.js';
import { isPoint, maxEvents, routeFor, samePoint, travelLog, tripHint, tripRecord } from './journey.js';
import { allowedPins, asChoice, changePin, findPin, loadPins, pinLines, publicPoint, sameLabel, sharedPins, suggest } from './pins.js';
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
        pins:loadPins(raw.pins,local),
        updates:raw.marker===true && raw.updates===true, reports:loadReports(raw.reports),
        auto: raw.auto !== false, marker: raw.marker === true, radius: radii.includes(raw.radius) ? raw.radius : 500,
        range:ranges.includes(raw.range)?raw.range:0.35, fog:raw.fog===true, tracks:raw.tracks!==false,sendTrip:raw.sendTrip===true,
        sendEnvironment:raw.sendEnvironment!==false,
        adapt:raw.adapt!==false,maxRange:caps.includes(raw.maxRange)?raw.maxRange:30000,
        sendNature:raw.sendNature!==false,sendCulture:raw.sendCulture!==false,sendTransport:raw.sendTransport!==false,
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
    // MVU may append a status placeholder after MESSAGE_RECEIVED. It is
    // not a new story or a reason to discard a correction on this swipe.
    let text=m.mes;
    if(typeof text==='string'&&/<Scene(?:Atlas|Location)>/i.test(text)&&/<StatusPlaceHolderImpl\s*\/>\s*$/i.test(text)){
        const record=readSceneRecord(m);
        if(record?.suffix)text=text.slice(0,-record.suffix.length);
    }
    const key = [m.send_date, m.swipe_id ?? 0, m.is_user, text].join('|');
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
    let searching = false, dismissed = null, dirty=false, suggestion=null;
    let storyTurn = false;
    const ctx = context();
    const events = ctx.eventTypes || ctx.event_types;
    const unbind = bindSceneFormatter(ctx.messageFormatter, () => {
        const config = context().chatMetadata?.[KEY];
        return config?.marker || config?.markerUsed || config?.atlas?.markerUsed;
    });
    const markerAvailable = () => !!unbind && !!events.CHAT_COMPLETION_PROMPT_READY && context().mainApi === 'openai';
    const shouldMark = () => live() && (!local()||!!world) && state.enabled && state.auto && state.marker && !state.locked && markerAvailable();
    const rule=()=>state.updates?UPDATE_RULE:TAG_RULE;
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
    const names = () => [...state.aliases.map(r=>r.name),...state.pins.map(p=>p.name),...(world?.places.flatMap(p=>[p.name,...p.aliases])??[])];
    const aliasFor = q=>state.aliases.find(r=>r.name===q);
    function knownNames(entry,aliases,i=context().chat.length-1) {
        const {places}=candidatePool(entry,i);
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
    // ST assigns the *next* swipe number while the prior text is still
    // displayed. That empty slot must not inherit the replaced outcome.
    const pendingSwipe=m=>Array.isArray(m?.swipes)&&m.swipes.length>0&&m.swipe_id>=m.swipes.length;
    // Costs and connection choices belong to this page, never to an
    // imported character, world or chat. Only a normal, armed generation
    // with a fresh assistant reply may start an automatic request.
    let parser={mode:'off',source:'',note:''},analysisTask=null,armed=null;
    const standalone=()=>parser.mode==='separate'&&state.updates;
    const ownRecord=i=>state.reports.findLast(entry=>entry.i===i&&matches(context().chat,entry));
    function acceptedPosition(record,i){
        if(!record?.position)return '';
        const ctx=context(),last=lastConfirmed();
        // An unchanged, already known place needs no second paid opinion.
        if(last?.point?.name===record.position)return record.position;
        return reportedPosition(record,ctx.chat[i-1],ctx.name1,knownNames(last,names()));
    }
    function updateAt(i){
        const message=context().chat[i],entry=ownRecord(i);
        return mergedUpdate(message,entry,!!entry?.repair&&!acceptedPosition(changeSet(message),i));
    }
    function changedPlace(i,savedNames){
        const chat=context().chat,m=chat[i];
        const value=messagePlace(m,savedNames);
        if(!state.updates||!value||!m?.variables?.[m.swipe_id??0]?.stat_data)return value;
        // MVU snapshots carry over unchanged fields. The copy made for a
        // missing patch must not drag a corrected position back next turn.
        for(let j=i-1;j>=Math.max(i-6,0);j--){
            const prev=chat[j];
            if(prev?.is_system||!prev?.variables?.[prev.swipe_id??0]?.stat_data)continue;
            if(value===messagePlace(prev,savedNames)&&lastConfirmed()?.point)return '';
            break;
        }
        return value;
    }
    function stopAnalysis(reset=false,note=''){
        analysisTask?.controller.abort();
        if(analysisTask)clearTimeout(analysisTask.timer);
        analysisTask=null;clearTimeout(armed?.timer);armed=null;
        if(reset)parser={mode:'off',source:'',note:''};
        else parser.note=note;
    }
    function analysis(source,mode){
        if(!ready())return;
        if(mode==='off'){stopAnalysis(true);render();return;}
        if(!['manual','missing','separate'].includes(mode)||!state.updates||!shouldMark()||
            !analysisSources(context()).some(s=>s.id===source))return;
        stopAnalysis(true);
        parser={source,mode,note:''};render();
    }
    function analysisMatches(a){
        if(!a||!live()||state.locked||!state.auto||!state.updates||!state.enabled)return false;
        const chat=context().chat;
        return id===a.chatKey&&worldId===a.worldId&&a.i===chat.length-1&&matches(chat,a)&&!pendingSwipe(chat[a.i]);
    }
    function applyRecovery(a,repair) {
        const current=ownRecord(a.i);
        const entry=current??{i:a.i,mark:a.mark,off:0};
        if(entry.repair)return;
        const message=context().chat[a.i],original=changeSet(message);
        entry.repair=repair;
        if(!current)state.reports=[...state.reports,entry].slice(-reportLimit);
        const result=updateAt(a.i);
        const count=result?.items.filter(r=>r.supplement).length||0;
        const previous=row();
        const keep=previous?.i===a.i&&previous?.point;
        const canMove=!keep&&!acceptedPosition(original,a.i);
        // Never override a current manual choice, a card update or a valid
        // primary record, and never resolve new report names as coordinates.
        if(canMove&&result?.position&&!['原地','未知'].includes(result.position)) {
            const tag=turnTag(a.i,names());
            const last=lastConfirmed();
            if(tag?.waiting==='途中'){
                cancel();record(a,{awaiting:'途中',source:'补解析'});
            }else if(tag?.name&&last?.point?.name!==tag.name) {
                const pool=world?itinerary().visible:candidatePool(last,a.i).places;
                const found=world?worldMatches(world,tag.name,pool):pool.filter(p=>p.name===tag.name&&valid(p));
                cancel();
                if(found.length===1)void setPoint(found[0],'补解析',a);
                else record(a,{awaiting:tag.name,choices:found.slice(0,8).map(compact),source:'补解析'});
            }
        }
        parser.note=count?'解析完成，补入 '+count+' 条见闻。':'解析完成，没有新增见闻。';
        if(repair.partial)parser.note+='出处不符的部分已忽略。';
        save();render();
    }
    async function recover(manual=true) {
        if(!ready()||!shouldMark()||!state.updates||parser.mode==='off'||analysisTask)return;
        const ctx=context(),a=reportTarget();
        if(!a||ownRecord(a.i)?.repair)return;
        const message=ctx.chat[a.i],primary=changeSet(message);
        const last=lastConfirmed();
        if(!manual&&parser.mode==='missing'&&primary&&!primary.issue&&acceptedPosition(primary,a.i))return;
        const point=world?pointIn(world,last?.point):last?.point;
        const {visible}=itinerary();
        const candidates=point?selectContext({point,world,visible,pins:visiblePins(),reports:roadEvidence(last,visible),
            places:Array.isArray(last?.places)?last.places:[],
            settings:state,story:ctx.chat.slice(-3),turn:planValid(survey)?survey.result:null}).selected:[];
        const input=recoveryInput({message,current:point?.name,player:ctx.name1,known:candidates.map(o=>o.name)});
        if(!input){parser.note='没有可解析的正文。';render();return;}
        const controller=new AbortController();
        const job={a,controller};
        analysisTask=job;
        job.timer=setTimeout(()=>{
            if(analysisTask===job){stopAnalysis(false,'解析超时，未更改地图。可手动重试。');render();}
        },45000);
        parser.note=input.shortened?'正在核对正文末尾 10000 字…':'正在核对本轮正文…';
        render();
        try{
            const repair=await requestRecovery(ctx,parser.source,input,controller.signal);
            if(analysisTask!==job||!analysisMatches(a))return;
            if(repair)applyRecovery(a,repair);
            else parser.note='返回的格式或出处不符，未更改地图。可补记或重试。';
        }catch{
            if(analysisTask===job&&analysisMatches(a))parser.note='解析请求未完成。请检查所选连接，或手动补记。';
        }finally{
            clearTimeout(job.timer);
            if(analysisTask===job){
                analysisTask=null;
                if(!analysisMatches(a))parser.note='';
                if(live())render();
            }
        }
    }
    function reportTarget(){
        const chat=context().chat,m=chat.at(-1);
        if(!state.updates||!m||m.is_user||m.is_system||!m.mes?.trim()||pendingSwipe(m))return null;
        return {...anchor(chat),worldId,chatKey:id};
    }
    function addReport(target,name,statusText,source){
        if(!ready()||!target)return '请重新打开地图。';
        const now=reportTarget();
        if(!now||target.chatKey!==id||target.worldId!==worldId||target.i!==now.i||target.mark!==now.mark)
            return '回复版本已变化，请重新补记。';
        const previous=state.reports.find(e=>e.i===now.i&&e.mark===now.mark);
        const entry=previous||{i:now.i,mark:now.mark,off:0};
        const {visible}=itinerary(),seen=new Set(visible.map(p=>p.id));
        const here=lastConfirmed();
        const candidates=world?visible:[here?.point,...(here?.places||[])].filter(Boolean);
        const namesOf=p=>[p.name,...(p.aliases||[])].filter(Boolean);
        const hidden=world?world.places.filter(p=>!seen.has(p.id)).flatMap(namesOf):[];
        const error=editReport(entry,name,statusText,source,context().chat[now.i],candidates.flatMap(namesOf),hidden);
        if(error)return error;
        if(!previous)state.reports=[...state.reports,entry].slice(-reportLimit);
        save();render();return '';
    }
    function rememberReports(i) {
        if(!state.updates||!state.auto||state.locked||!Number.isInteger(i)||i<0)return;
        const chat=context().chat;
        const update=changeSet(chat[i]);
        if(!update?.items.length)return;
        const a=anchor(chat,i);
        if(state.reports.some(e=>e.i===i&&e.mark===a.mark))return;
        state.reports=[...state.reports,{...a,off:0}].slice(-reportLimit);
        save();
    }
    function reviewReport(item){
        if(!ready()||!state.updates||!item?.review||!item.mapped||item.ambiguous||item.ignored||
            item.viewKey!==id||item.viewEpoch!==epoch||![0,1,2].includes(item.index))return;
        const entry=ownRecord(item.i);
        if(!entry||entry.mark!==item.mark||entry.off&(1<<item.index))return;
        const original=updateAt(item.i)?.items?.[item.index];
        if(!needsReview(original)||original.quote!==item.quote)return;
        if(item.pending)entry.approved=(entry.approved||0)|(1<<item.index);
        else entry.approved&=~(1<<item.index);
        save();render();
    }
    function toggleReport(item) {
        if(!ready()||!state.updates||!item||![0,1,2,3,4,5].includes(item.index))return;
        const entry=state.reports.find(e=>item.i===e.i&&item.mark===e.mark);
        if(!entry||!matches(context().chat,entry))return;
        entry.off^=1<<item.index;
        save();render();
    }
    function turnTag(i,savedNames) {
        if(!state.marker)return null;
        const chat=context().chat;
        const update=state.updates&&updateAt(i);
        const name=reportedPosition(update,chat[i-1],context().name1,knownNames(row(),savedNames));
        return name?sceneResult(chat[i],savedNames,name):sceneResult(chat[i],savedNames);
    }

    // A query is scoped to a single player message and a single origin.
    // It must not leak into a swipe, another chat, a changed map or a later goal.
    let survey=null,planningSource='',planningTicket=null;
    const originKey=p=>!p?'':world?[p.id,p.x,p.y].join('/'):coordinateKey(p);
    function endSurvey(reset=false){
        survey?.controller?.abort();
        if(survey)clearTimeout(survey.timer);
        survey=null;
        if(reset)planningSource='';
        planningTicket=null;
    }
    function configurePlanner(source){
        if(!ready()||!state.adapt||source&&!analysisSources(context()).some(p=>p.id===source))return;
        endSurvey();planningSource=source;render();
    }
    function planValid(job){
        if(!job||survey!==job||!live()||!state.enabled||!state.adapt||state.locked&&!state.pin||worldId!==job.map)return false;
        const chat=context().chat;
        return matches(chat,job.anchor)&&job.anchor.i===chat.findLastIndex(m=>m.is_user&&!m.is_system)&&
            job.origin===originKey(lastConfirmed()?.point);
    }
    // The search result is transient. Store only the map points that
    // made it into the player's request, never the prompt or the reply.
    // Do not expand last.places or change the user's permanent radius.
    function rememberOffers(job,selected,background,visible,places){
        if(!job?.result||job.sent||job.pending||
            job.anchor.i!==context().chat.length-1||!background)return;
        const printed=new Set(selected.filter(p=>p.name&&background.includes(p.name)).map(p=>p.name));
        const pool=world?visible:[...(Array.isArray(places)?places:[]),...(job.result.extra||[])];
        // Retain duplicate-name ambiguity, not a whole radius of candidates.
        // Two different matches are enough to prohibit an automatic choice.
        const seen=new Map();
        for(const p of pool){
            if(!printed.has(p.name)||!isPoint(p,world)||!exposed(p,state))continue;
            const same=seen.get(p.name)||[];
            if(same.length>=2||same.some(o=>samePoint(p,o,world)))continue;
            same.push(compact(p));
            seen.set(p.name,same);
        }
        job.sent=[...seen.values()].flat();
    }
    function candidatePool(last,i){
        const local=Array.isArray(last?.places)?last.places:[];
        const fallback={places:local,radius:state.radius};
        const job=survey,chat=context().chat;
        if(!last?.point||!job?.sent?.length||job.map!==worldId||
            job.origin!==originKey(last.point)||!matches(chat,job.anchor)||!state.adapt||
            !world&&job.result.radius>Math.max(state.radius,state.maxRange)||i<=job.anchor.i)return fallback;
        const end=Math.min(i,chat.length-1);
        // Either the reply to this exact request or the very next player
        // message can use these coordinates. Replaced replies cannot.
        const between=chat.slice(job.anchor.i+1,end+1).filter(m=>!m.is_system);
        if(between.length===0||between.length>2||between[0].is_user||pendingSwipe(between[0])||
            between.length===2&&(!between[1].is_user||!job.reply||!matches(chat,job.reply)))return fallback;
        if(job.reply&&!matches(chat,job.reply))return fallback;
        const places=world?[]:local.filter(p=>valid(p)&&relative(last.point,p).distance<=state.radius);
        // An immediate assistant echo of "the second one" still refers
        // to the previous ordered list. Never carry this to a later query.
        const linked=job.list&&between.length===1&&matches(chat,job.list.anchor)&&matches(chat,job.list.reply);
        for(const p of linked?job.list.sent:job.sent){
            if(!exposed(p,state)||places.some(o=>o.name===p.name&&samePoint(o,p,world)))continue;
            places.push(p);
        }
        return {places,radius:job.result.radius,reply:between[0],offered:job.sent,links:job.result.links,
            list:{sent:job.sent,anchor:job.anchor,reply:job.reply}};
    }
    function roadEvidence(last,visible,extra=[]){
        if(!state.updates||!state.enabled)return [];
        const places=Array.isArray(last?.places)?last.places:[];
        const sites=[last?.point,...places].filter(Boolean);
        for(const p of extra)if(!sites.some(q=>q.name===p.name&&samePoint(q,p,world)))sites.push(p);
        const facts=Array.isArray(last?.environment?.lines)?last.environment.lines.slice(0,20):[];
        return collectReports(state.reports,context().chat,world,visible,sites.concat(facts).filter(Boolean),matches);
    }
    // Consult this branch's verified stops only. A visit cannot disclose a
    // now-hidden point or bypass a disabled layer, name collision or range.
    function pastVisit(message,last,trip,completed=false) {
        if(!state.adapt||!last?.point||trip.moving||!/回|折返/.test(message?.mes))return;
        const past=revisitTarget(message,trip.journey.stops,context().chat,completed);
        if(!past||samePoint(past,last.point,world)||!exposed(past,state)||
            state.pins.some(t=>!t.shared&&sameLabel(t.name,past.name)))return;
        const sites=world?trip.visible:[...trip.journey.visited,...(last.places||[])];
        const matchesName=sites.filter(p=>p.name===past.name||p.aliases?.includes(past.name));
        if(!matchesName.length||!matchesName.every(p=>samePoint(p,past,world)))return;
        const offset=world?mapOffset(world,last.point,past):relative(last.point,past);
        const local=world?offset.ratio<=state.range+1e-9:offset.distance<=state.radius;
        if(!local&&(!state.maxRange||offset.distance==null||offset.distance>state.maxRange))return;
        return {point:past,radius:world?state.radius:Math.max(state.radius,offset.distance)};
    }
    async function prepareSearch(i,allowCloud){
        const ctx=context(),chat=ctx.chat,m=chat[i];
        if(!state.enabled||!state.adapt||!m?.is_user||m.is_system||i!==chat.length-1)return;
        if(planValid(survey)&&survey.anchor.i===i)return;
        const last=row();
        const prior=candidatePool(last,i);
        endSurvey();
        const trip=itinerary();
        if(!last?.point||last.awaiting||trip.moving)return;
        const here=world?pointIn(world,last.point):last.point;
        const turn=chat.slice(-3).filter(m=>!m.is_system);
        const plan=planFor(turn);
        // A completed arrival already refreshes this point. Don't repeat
        // the errand's wider search unless the player also asks a new question.
        if(last.i===i&&plan.goals.length&&plan.goals.every(g=>matchesGoal(here,g))&&
            !/附近|周围|另[一家]|找|还有|继续|再|[?？]/.test(m.mes))return;
        // A remembered visit may supply one destination, never a move.
        // Respect current visibility and range even when the log is longer.
        const recall=pastVisit(m,last,trip);
        if(recall){
            const {point:past,radius}=recall;
            survey={anchor:anchor(chat,i),map:worldId,origin:originKey(last.point),pending:false,
                result:{plan:{...plan,picks:[past.name],choice:past.name},extra:world?[]:[past],radius,
                    search:'回访 · '+past.name}};
            render();return;
        }
        if(prior.reply){
            const chosen=proposedChoice(turn,here,prior.offered,prior.reply,prior.radius,!!world);
            if(chosen){
                const key=!world&&coordinateKey(chosen);
                const links=key&&prior.links?.[key]?{[key]:prior.links[key]}:undefined;
                survey={anchor:anchor(chat,i),map:worldId,origin:originKey(last.point),pending:false,list:prior.list,
                    result:{plan:{...plan,picks:[chosen.name],choice:chosen.name},extra:world?[]:[chosen],links,radius:prior.radius,
                        search:'沿用上轮地点 · '+chosen.name}};
                render();return;
            }
        }
        const source=allowCloud&&plan.complex?planningSource:'';
        if(!source&&(!plan.goals.length||world||!state.maxRange||!provider.explore)){
            if(plan.compare||world){
                survey={anchor:anchor(chat,i),map:worldId,origin:originKey(last.point),pending:false,
                    result:{plan,radius:state.radius}};
                render();
            }
            return;
        }
        const controller=new AbortController();
        const job={anchor:anchor(chat,i),map:worldId,origin:originKey(last.point),controller,pending:true};
        survey=job;
        const {visible}=itinerary();
        render();
        let expire;
        const deadline=new Promise(resolve=>{
            expire=resolve;
            job.timer=setTimeout(()=>{controller.abort();resolve(null)},source?14500:4200);
            controller.signal.addEventListener('abort',()=>resolve(null),{once:true});
        });
        try {
            const request=planTurn(ctx,provider,{world,point:here,places:Array.isArray(last.places)?last.places:[],visible,
                pins:visiblePins(),reports:roadEvidence(last,visible),
                settings:state,story:turn,source,onPartial:data=>{job.partial=data}},controller.signal);
            const result=await Promise.race([request,deadline]);
            if(!planValid(job)||chat.length!==i+1)return;
            job.result=result||job.partial||{plan,cloud:'检索超时，使用近处资料'};
            if(!result&&job.partial)job.result={...job.partial,search:'水系核对超时，保留已查到的地点'};
        }catch{
            if(planValid(job))job.result={plan,cloud:'检索失败，使用近处资料'};
        } finally {
            clearTimeout(job.timer);expire(null);
            if(survey===job){job.pending=false;if(live())render();}
        }
    }
    // Keep narrative, card and coordinate scopes separate. A newly mentioned
    // name is not automatically a pin, and a pin is not proof of arrival.
    function positionContext(point,last,visible){
        if(!point)return {note:'',conflict:''};
        const ctx=context(),chat=ctx.chat,n=knownNames(last,names());
        const safe=q=>q&&!state.pins.some(t=>!t.shared&&sameLabel(t.name,q))&&(!world||!world.places.some(p=>!visible.some(v=>v.id===p.id)&&
            [p.name,...p.aliases].some(v=>q.includes(v))))?label(q,30):'';
        let card='',story='';
        const latest=chat.at(-1);
        const moved=latest?.is_user&&last.i===chat.length-1&&last.source!=='手动';
        for(let i=chat.length-1;i>=Math.max(0,chat.length-6);i--){
            const m=chat[i];if(m.is_system)continue;
            if(!card&&!pendingSwipe(m))card=safe(cardLabel(m.variables?.[m.swipe_id??0],n));
            if(!m.is_user){
                if(moved||i<chat.length-3||pendingSwipe(m))break;
                const parsed=turnTag(i,n);
                if(parsed?.stay||parsed?.waiting)break;
                const prose=detectScene(m,ctx.name1,n);
                const explicit=prose&&prose!=='途中'&&!referenceSpec(prose)?prose:parsed?.name;
                if(explicit&&explicit!=='途中'&&!referenceSpec(explicit))story=safe(explicit);
                // Never turn a prior scene into the current one after a move.
                break;
            }
        }
        card=card||safe(cardLabel(storage.variables,n));
        const same=q=>!q||q===point.name||point.aliases?.includes(q)||samePoint(aliasFor(q)?.point,point,world);
        if(same(card)&&same(story))return {note:'',conflict:''};
        const parts=[story?'正文场景：'+story:'',card?'卡片地名：'+card:''].filter(Boolean);
        return {card,story,conflict:'地图参照：'+point.name+' · '+parts.join(' · ')+'。各自保留，不推断移动。',
            note:'\n'+parts.join('，')+'。方位距离从地图参照点算，不代表已移动。',
            short:'\n'+parts.join('，')+'。未推断移动。'};
    }
    function render() {
        if (disposed) return;
        const ctx = context(), available = !!live();
        if(suggestion && (!available || suggestion[1].i!==ctx.chat.length-1 || suggestion.some(a=>!matches(ctx.chat,a))))cancel();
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
        const activeSurvey=planValid(survey)?survey:null;
        const pins=enabled?allowedPins(state,world,visible,journey.visited):[];
        const activeUpdates=enabled&&state.updates;
        const reports=activeUpdates?roadEvidence(last,visible,activeSurvey?.result?.extra):[];
        let {selected,plan,base,extendedTo,closures=[]}=atPoint?selectContext({
            pins,reports,
            point,world,visible,places:Array.isArray(last.places)?last.places:[],story,settings:state,turn:activeSurvey?.result,
        }):{selected:[],plan:{goals:[]}};
        const original=selected;
        const authored=closures.filter(r=>r.fromNote).map(r=>r.site);
        const described=authored.length?contextPoint(world,point,visible,[...selected,...authored],state):point;
        const road=crossingLines(closures,described,Math.min(85,state.budget-78));
        const shareable=atPoint?sharedPins(pins,point,world,plan,story,state)
            .filter(p=>!road.included.some(r=>r.pin===p.id)):[];
        const maxNotes=Math.min(105,state.budget-78)-road.text.length;
        const usedPins=[];
        const protectedSite=p=>p.focus||p.requestedSide||plan.pair?.includes(p.name)||isRelevant(p,plan);
        const directed=!!(plan.goals.length||plan.picks?.length||selected.some(p=>p.focus));
        let remaining=selected;
        for(const pin of shareable){
            if(usedPins.length>=3)break;
            const attached=remaining.find(p=>findPin([pin],p,world));
            if(directed&&!pin.here&&pin.score<6&&!(pin.access&&attached&&protectedSite(attached)))continue;
            if(plan.idle&&!pin.here&&!pin.access)continue;
            const extra=!pin.here&&!attached;
            let next=remaining;
            if(extra&&remaining.length+usedPins.filter(t=>t.extra).length>=state.count){
                const index=remaining.findLastIndex(p=>(!protectedSite(p)||pin.score===10&&!p.focus&&!p.requestedSide)&&!usedPins.some(t=>findPin([t],p,world)));
                if(index<0)continue;
                next=remaining.filter((_,i)=>i!==index);
            }
            const proposed=[...usedPins,{...pin,extra}];
            if(pinLines(proposed,next,maxNotes,world).included.length<proposed.length)continue;
            usedPins.push(proposed.at(-1));remaining=next;
        }
        const personal=pinLines(usedPins,remaining,maxNotes,world);
        if(personal.text)selected=remaining;
        const forModel=atPoint?authored.length&&original===selected?described:
            contextPoint(world,point,visible,[...selected,...authored],state):point;
        const display=atPoint&&(!state.sendNature||!state.sendCulture||!state.sendTransport)?selectContext({
            point,world,visible,pins,reports,places:Array.isArray(last.places)?last.places:[],story,turn:activeSurvey?.result,
            settings:{...state,sendNature:true,sendCulture:true,sendTransport:true},
        }).selected:original;
        const position=atPoint?positionContext(point,last,visible):{note:'',conflict:''};
        const environment=atPoint && !world ? last.environment : null;
        const facts=Array.isArray(environment?.lines)?environment.lines.filter(f=>typeof f?.text==='string').slice(0,20):[];
        const relief=wantsRelief() && environment?.relief || null;
        const extended=activeSurvey?.result?.links;
        const links=extended?{...extended,...environment?.links}:environment?.links;
        for(const item of reports)if(item.review){item.viewKey=id;item.viewEpoch=epoch}
        const recent=ctx.chat.length-1-(ctx.chat.at(-1)?.is_user?1:0);
        const target=activeUpdates?reportTarget():null;
        const latest=target&&state.auto&&!state.locked?updateAt(target.i):null;
        const missingRecord=target&&state.markerUsed&&!latest&&!analysisTask&&state.auto&&!state.locked&&
            !reports.some(r=>r.manual&&r.i===target.i&&!r.ignored);
        const conflict=position.conflict;
        const issue=reports.some(r=>r.pending&&!r.ignored)?'有设施损毁的描述待核。确认前仅提示通行待核。':latest?.issue||(latest?.proof&&!acceptedPosition(latest,target.i)?
            '在场依据与位置不符，已按正文核对。':missingRecord?'本轮未附地理变化，有需要可补记。':'');
        const allowed=r=>{
            if(['通行','中断','受限'].includes(r.status)&&road.included.some(c=>c.site.name===r.name))return false;
            if(personal.included.some(t=>t.access&&[t.name,t.original].some(n=>sameLabel(n,r.name))&&
                ['通行','中断','受限'].includes(r.status)))return false;
            if(state.pins.some(t=>!t.shared&&sameLabel(t.name,r.name)&&!sameLabel(t.point.name,r.name)))return false;
            const site=(world?visible:last?.places)?.find?.(p=>p.name===r.name);
            return exposed(site||r,state);
        };
        const notes=atPoint?road.text+personal.text+reportLines(reports.filter(allowed),forModel,selected,story,
            Math.min(105,state.budget-84)-personal.text.length-road.text.length,{...state,worldId,recent}):'';
        function describe(budget,point) {
            let background='';
            const share=enabled && route && state.sendTrip;
            if (atPoint && world) {
                const stops=share && route.authored?new Set(route.legs.map(l=>l.to.id)):null;
                let hint='';
                if(share) {
                    const access=state.sendEnvironment ? accessNote(point).length : 0;
                    // Prefer the first nearby result over extra itinerary detail.
                    for (const n of [1,0]) {
                        const minimum=worldSummary(world,point,selected.slice(0,n),budget,false,state.fog,stops).length;
                        hint=tripHint(route,false,Math.min(135,budget-minimum-access-1),journey.plan?.transfer);
                        if(hint)break;
                    }
                }
                const remaining=budget-(hint?hint.length+1:0);
                background=worldSummary(world,point,selected,remaining,state.sendEnvironment,state.fog,hint?stops:null);
                if(hint) background+='\n'+hint;
            } else if (atPoint) {
                const opts={infoWater:state.infoWater&&state.sendNature,infoLand:state.infoLand,
                    infoRoads:state.infoRoads&&state.sendTransport,infoTerrain:state.infoTerrain&&state.sendNature,sendEnvironment:state.sendEnvironment,links,relief,plan};
                background=summary(point,selected,budget,facts,opts);
                const hint=share?tripHint(route,false,Math.min(105,budget-60)):'';
                if (hint) {
                    const lines=background.split('\n');
                    const protect=Math.max(2,lines.findIndex(line=>line.includes('通行须核实'))+1);
                    while(lines.length>protect && lines.join('\n').length+1+hint.length>budget)lines.pop();
                    if(lines.join('\n').length+1+hint.length<=budget)background=[...lines,hint].join('\n');
                }
            } else if(share && awaiting==='途中') {
                background=tripHint(route,true,budget);
            }
            return background;
        }
        // Protect actual geography before optional prose. If the reduced
        // allowance would lose a named landmark, water barrier or access
        // condition, first drop the hint and compact the explanatory labels.
        const hint=atPoint?spatialHint(world,plan,selected,reports,state,story):'';
        const split=position.note;
        const baseLimit=plan.idle&&state.adapt&&!split&&!notes&&!route?Math.min(128,state.budget):state.budget;
        const initial=describe(baseLimit,forModel); // Reference for constraints that must survive compaction.
        const focus=selected.find(p=>p.focus);
        const protect=text=>(!focus||!initial.includes(focus.name)||text.includes(focus.name))&&
            (!personal.text||split||selected.every(p=>!protectedSite(p)||!initial.includes(p.name)||text.includes(p.name)))&&
            (!initial.includes('通行须核实')||text.includes('通行须核实'))&&
            (!initial.includes('通行注记')||text.includes('通行注记')||notes);
        const center=extra=>{
            if(!extra||!forModel?.note)return forModel;
            const fresh=reports.filter(r=>!r.ignored&&r.source==='亲见'&&(extra.includes(r.name+'（'+r.status)||
                r.pending&&extra.includes(r.name+'（通行待核')));
            if(road.text&&extra.includes(road.text))
                for(const c of road.included)fresh.push({name:c.site.name,status:'中断'});
            if(personal.text&&extra.includes(personal.text))
                for(const t of personal.included)if(t.access)fresh.push({name:t.original||t.name,status:'受限'});
            const changed=fresh.filter(r=>['通行','受限','中断'].includes(r.status));
            const note=forModel.note.split(/(?<=[。！？!?])/u).map(line=>{
                if(!changed.some(r=>line.includes(r.name))||
                    !(accessNote({note:line})||/有船|渡船|帆船|船只|班船|班车|航班|航线|通向/.test(line)))return line;
                // When two crossings share a sentence, correcting one must
                // not erase an independently verified closure on the other.
                return closures.filter(r=>r.fromNote&&line.includes(r.site.name)&&
                    !changed.some(c=>c.name===r.site.name)).map(r=>r.site.name+r.status+'。').join('');
            }).join('');
            return note===forModel.note?forModel:{...forModel,note};
        };
        let background=initial;
        if(atPoint&&(split||notes||hint)){
            const combinations=[
                [split,notes,hint],[split,notes,''],[position.short,notes,''],
                [position.short,'',''],['',notes,''],
            ];
            const handled=new Set();
            for(const [distinction='',changes,relation] of combinations){
                const tail=distinction+changes+(relation?'\n'+relation:'');
                if(!tail||handled.has(tail))continue;
                handled.add(tail);
                const room=baseLimit-tail.length;
                if(room<44||split&&!distinction)continue;
                let text=describe(room,center(changes));
                if(!protect(text))continue;
                if(relation&&selected.slice(0,2).some(p=>initial.includes(p.name)&&!text.includes(p.name)))continue;
                if(relation&&plan.pair?.some(n=>!text.includes(n)))continue;
                if(split)text=text.replace('当前位置：','地图参照：');
                if(text.length<=room){background=text+tail;break;}
            }
            if(split&&!background.includes('地图参照：')){
                // Even unusually long names must not misrepresent the anchor.
                background=initial.replace('当前位置：','地图参照：');
            }
        }
        if(atPoint)rememberOffers(activeSurvey,selected,background,visible,last.places);
        prompt(background);
        const saved=enabled && awaiting && !moving ? choicesFor(current?.choices,visible) : [];
        const offered = !searching && !pending && !results.length && dismissed!==current && saved.length>0;
        const notice = offered ? (current.indirect?'回复未标明终点，可能已到「'+awaiting+'」。请确认。':'请确认「'+awaiting+'」的位置') : status;
        paint({ ...state, pins, available, enabled, point, selected, display, background, status:notice,dirty,reports,issue,conflict,reportTarget:target,signals:reportSignals(reports),
            local:local(),worldId,world,loading,missing,journey,visible,route,moving,chatKey:id,
            elevation:wantsRelief(),relief,links,
            results:offered?saved:results, pending:offered?awaiting:pending, searching, awaiting,
            choiceCount:saved.length, canRestore:!!saved.length && !offered && !searching,
            pendingKey:awaiting ? [current.i,current.mark,awaiting].join('/') : '',
            planning:{source:planningSource,available:enabled?analysisSources(ctx):[],busy:!!activeSurvey?.pending,
                goals:plan.goals,base,extendedTo,note:[activeSurvey?.result?.cloud,activeSurvey?.result?.search].filter(Boolean).join(' · ')},
            analysis:{...parser,available:activeUpdates?analysisSources(ctx):[],busy:!!analysisTask,done:!!latest?.repaired},
            markerAvailable:markerAvailable(), markerRule:shouldMark()&&!standalone() ? rule() : '', environment,facts,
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
        suggestion=null;
        status = pending = '';
        results = [];
    }
    function releaseWaiters() {
        for(const done of mapWaiters) done();
        restoring=null;
    }
    function load() {
        stopWriting();
        endSurvey(true);
        stopAnalysis(true);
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
        endSurvey((next?.id||'')!==worldId);
        stopAnalysis((next?.id||'')!==worldId);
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
        if(!ready())return;
        to=pinPoint(to);
        if (state.locked || row()?.awaiting || !isPoint(to,world))return;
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
        // A card-only bootstrap or a corroborated correction should not
        // count as two arrivals at the same message.
        if (!a.refresh && (a.source==='变量'||data.source==='变量')) {
            const prior=state.trail.findLast(r=>r.i===a.i && r.mark===a.mark);
            if(prior?.point&&prior.source!=='手动')
                state.log=state.log.filter(r=>!r.point||r.i!==a.i||r.mark!==a.mark);
        }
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
        if(!ready())return;
        p=pinPoint(p);
        if(!isPoint(p,world))return;
        if(!a){stopAnalysis();endSurvey();}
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

    function showSites(ids) {
        if(!ready()||!world||!Array.isArray(ids))return;
        const visible=new Map(itinerary().visible.map(p=>[p.id,p]));
        const current=row()?.point;
        if(validXY(current)&&!current.id)visible.set(undefined,current);
        for(const t of visiblePins())visible.set('#'+t.id,asChoice(t));
        cancel();
        results=[...new Set(ids)].map(id=>visible.get(id)).filter(Boolean);
        status=results.length?'此处有多个标注，选择后可核对坐标。':'';
        render();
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
        const personal=state.pins.find(t=>sameLabel(q,t.name));
        if(personal){
            const t=visiblePins().find(p=>p.id===personal.id);
            if(!t)return;
            if(automatic){
                if(!t.shared&&!sameLabel(t.point.name,t.name))return;
                return setPoint(t.point,'标注',a);
            }
            cancel();results=[asChoice(t)];status='查看本聊天的标注';render();return;
        }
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
            const pool=candidatePool(current,before);
            const local=resolveLocal(q,current?{...current,places:pool.places}:current,history,previous,pool.radius);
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

    function turnGoal(i,previous) {
        const chat=context().chat;
        if(!previous?.point||previous.i>=i||!chat[i-1]?.is_user||!chat[i]||chat[i].is_user||chat[i].is_system)return;
        const trip=itinerary();
        if(trip.moving)return;
        const pool=candidatePool(previous,i);
        const offered=world&&pool.offered?trip.visible.filter(p=>pool.offered.some(q=>p.id===q.id)):null;
        const target=world?nearbyWorld(world,pointIn(world,previous.point),offered||trip.visible,offered?1:state.range,1,[chat[i-1]])[0]:
            selectNearby(previous.point,pool.places,pool.radius,1,[chat[i-1]])[0];
        if(target?.focus)return target;
    }
    function inferredArrival(i,previous) {
        const {chat,name1}=context(),reply=chat[i];
        if(!previous?.point||previous.i>=i||!reply||reply.is_user||reply.is_system||pendingSwipe(reply))return;
        // An opted-in parser still owns a missing marker. Recording a guess
        // here would prevent that parser from applying its verified result.
        if(state.updates&&['missing','separate'].includes(parser.mode))return;
        const trip=itinerary();
        if(trip.moving)return;
        const pool=candidatePool(previous,i);
        const origin=pointIn(world,previous.point);
        const available=world?trip.visible.filter(p=>mapOffset(world,origin,p).ratio<=state.range+1e-9||
            pool.offered?.some(o=>o.id===p.id)):pool.places.filter(p=>valid(p)&&relative(origin,p).distance<=pool.radius);
        const found=arrivalFromProse(reply,name1,available,chat[i-1]);
        if(!found||!exposed(found,state)||samePoint(found,origin,world))return;
        if(state.pins.some(p=>!p.shared&&sameLabel(p.name,found.name)))return;
        if(world&&worldMatches(world,found.name).length!==1)return;
        return found;
    }
    function follow(i, force = false, supplied = '') {
        if (!ready()) return;
        if(status===pinNotice)status=pinNotice='';
        const chat = context().chat;
        if (active && !matches(chat, active)) cancel();
        render();
        if (!state.auto || state.locked || (!force && searching && !active?.automatic)) return;
        const a = anchor(chat, i);
        const previous = row();
        const savedNames=names();
        const chatValue = variablePlace(storage.variables,savedNames);
        const candidate = supplied || changedPlace(i,savedNames) || (previousVariable !== chatValue ? chatValue : '');
        previousVariable = chatValue;
        const anchorPoint=lastConfirmed();
        const fromCard=anchorPoint?.source==='变量';
        const corroborated=state.updates&&acceptedPosition(updateAt(i),i);
        const canIdentify=!world||!candidate||worldMatches(world,candidate,itinerary().visible).length===1;
        const separate=!!anchorPoint?.point&&(!fromCard||corroborated&&corroborated!==candidate||!canIdentify);
        // MVU is a different coordinate vocabulary. Once a map point has
        // independent evidence, keep both labels and resolve movement from
        // actual arrivals, not from a late card-only snapshot.
        const together=candidate&&state.updates&&updateAt(i);
        // Two matching labels can disambiguate a witnessed action in an
        // unnamed interior. Neither can make a bystander's arrival our own.
        const supported=together?.proof&&candidate===together.position&&
            reportedPosition({...together,named:true},chat[i-1],context().name1,knownNames(previous,savedNames))&&
            (world?worldMatches(world,candidate,itinerary().visible):candidatePool(previous,i).places.filter(p=>p.name===candidate))?.length===1;
        const field=(!separate||supported)?candidate:'';
        if (!force && previous?.i === i && previous.mark === a.mark && (!field || previous.source === '手动')) return;
        const tag = !field ? turnTag(i,savedNames) : null;
        if (tag?.stay || (tag?.waiting==='未知' && previous?.awaiting)) return;
        let transitTarget;
        const history=!world&&chat[i]?.is_user&&/站定|站稳|停下了?脚步|停步|停住/.test(chat[i].mes)?
            itinerary().journey.visited.filter(p=>exposed(p,state)):[];
        const prose = !field && (!tag || tag.waiting==='途中') ?
            detectScene(chat[i],context().name1,knownNames(previous,savedNames,i).concat(history.map(p=>p.name)),value=>{transitTarget=value}) : '';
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
        if(!field&&!tag&&chat[i]?.is_user&&/回到/.test(chat[i].mes)&&(!name||referenceSpec(name))){
            const recall=pastVisit(chat[i],previous,itinerary(),true);
            if(recall)return setPoint(recall.point,'剧情',a);
        }
        if(!name && !tag) {
            const found=inferredArrival(i,previous);
            if(found)return setPoint(found,'正文推断',a);
            const target=turnGoal(i,previous);
            if(target && possibleArrival(chat[i-1],chat[i],context().name1,target.name)) {
                cancel();
                record(a,{awaiting:target.name,source:'待核实',indirect:true,choices:[compact(target)]});
                return;
            }
        }
        if (!force && previous?.awaiting===name && (previous.choices?.length || active?.query===name)) return;
        if (previous?.reference && previous.reference===name &&
            (previous.i===i || (!chat[i]?.is_user && previous.i===i-1))) return;
        const saved = aliasFor(name);
        const same = saved ? samePoint(previous?.point,saved.point,world) : previous?.point?.name === name;
        if (!name || (same && !previous.failed)) return;
        if(history.length && !saved && !state.pins.some(p=>sameLabel(p.name,name))){
            const known=history.filter(p=>p.name===name);
            const close=!previous?.point||known.length===1&&relative(previous.point,known[0]).distance<=80000;
            if(known.length===1&&close&&!candidatePool(previous,i).places.some(p=>p.name===name&&!samePoint(p,known[0],null)))
                return setPoint(known[0],'剧情',a);
        }
        if (active?.query === name && active.i === a.i && active.mark === a.mark) return;
        if (!force && previous?.awaiting === name && previous.i === i && previous.mark === a.mark) return;
        return search(name, true, { ...a, automatic: true, query: name, source: field ? '变量' : tag ? '回合标记' : '剧情' });
    }
    function scan(knownOnly=false,manual=false) {
        if (!ready() || state.locked || !state.auto) return;
        const { chat, name1 } = context();
        const savedNames=names();
        const field = changedPlace(chat.length-1,savedNames) || variablePlace(storage.variables,savedNames);
        const permitted=value=>!knownOnly || (world && worldMatches(world,value).length>0);
        if (field && permitted(field)) return follow(chat.length - 1, true, field);
        if (manual && row()?.indirect && row().i===chat.length-1) {
            cancel();dismissed=null;render();return;
        }
        const known=knownNames(row(),savedNames);
        for (let i = chat.length - 1; i >= Math.max(0, chat.length - 6); i--) {
            const tag=turnTag(i,savedNames);
            if(manual && tag?.stay && row()?.point)return;
            const value=changedPlace(i,savedNames) || tag?.name || tag?.waiting || (!tag && detectScene(chat[i],name1,known));
            if (value) {
                if (permitted(value)) return follow(i,true);
                return;
            }
            if(manual && !knownOnly && !tag && i===chat.length-1) {
                const target=turnGoal(i,row());
                if(target&&canSuggest(chat[i-1],chat[i],target.name)){
                    cancel();
                    suggestion=[anchor(chat,i-1),anchor(chat,i)];
                    results=[compact(target)];pending=target.name;
                    status='上轮目的地「'+target.name+'」尚未确认抵达。当前位置保持不变。';
                    render();return;
                }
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
        stopAnalysis();
        const last = lastConfirmed();
        if (!last) return;
        cancel();
        write(anchor(context().chat), last.point, '手动', last.places, last.failed,last.environment);
    }
    function visiblePins(){
        const {visible,journey}=itinerary();
        return allowedPins(state,world,visible,journey.visited);
    }
    function pinTarget(p) {
        if(!ready()||!isPoint(p,world))return null;
        const existing=findPin(visiblePins(),p,world);
        if(p.pinId&&!existing)return null;
        const point=existing?.point||publicPoint(p,local());
        return {key:id,epoch,map:worldId,id:existing?.id||'',point,
            initial:existing||suggest(point,local())};
    }
    let pinNotice='';
    function applyPin(target,fields){
        if(!ready()||target?.key!==id||target.map!==worldId||target.epoch!==epoch)
            return '已切换聊天或地图，请重新选择地点。';
        const {visible,journey}=itinerary();
        const err=changePin(state,world,visible,journey.visited,target,fields);
        if(err)return err;
        endSurvey();status=pinNotice=fields?(fields.shared?'已保存，在附近或相关时提供给模型。':'已保存为仅自己看。'):'已移除本聊天的标注。';
        results=[];pending='';save();render();return '';
    }
    function pinPoint(p){
        if(!p?.pinId)return p;
        return visiblePins().find(r=>r.id===p.pinId)?.point;
    }

    function addAlias(value){
        if(!ready()||!row()?.point)return '请先确认当前位置';
        const name=aliasName(value);
        if(!name)return '请用 1 到 18 个字、字母或数字命名，避开状态词';
        if(state.pins.some(t=>sameLabel(t.name,name)))return '已有同名标注。';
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
        if (!live() || !['enabled','locked','auto','marker','updates','radius','count','budget','sendEnvironment','range','fog','tracks','sendTrip','elevation','infoWater','infoRoads','infoLand','infoTerrain','adapt','maxRange','sendNature','sendTransport','sendCulture'].includes(key)) return;
        if (['marker','updates'].includes(key) && value && !markerAvailable()) return;
        if (key !== 'enabled' && key !== 'auto' && !state.enabled) return;
        if (key==='fog' && itinerary().moving) return;
        if(['enabled','auto','locked','radius','range','fog','adapt','maxRange','sendNature','sendCulture','sendTransport'].includes(key))
            endSurvey(!value&&['enabled','adapt','auto'].includes(key));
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
        if((!value&&['marker','enabled','auto','updates'].includes(key))||key==='locked'&&value)stopAnalysis(true);
        if(key==='updates'&&value)state.marker=true;
        if(key==='marker'&&!value)state.updates=false;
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
        stopAnalysis(true);
        endSurvey(true);
        state.trail = [];
        state.log = [];
        state.reports = [];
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
    function reconcileVariable(){
        if(!live()||!state.enabled||!state.auto||!state.updates||state.locked||loading||!world&&local())return;
        const chat=context().chat,i=chat.length-1;
        if(pendingSwipe(chat[i])||!chat[i]||chat[i].is_user||chat[i].is_system)return;
        const savedNames=names();
        const current=variablePlace(storage.variables,savedNames);
        const field=changedPlace(i,savedNames)||(current!==previousVariable?current:'');
        if(field)void follow(i,false,field);
    }
    // In ST 1.19 streaming can announce GENERATION_ENDED before
    // MESSAGE_RECEIVED. MVU can also emit an intermediate render as it
    // appends its footer. Accept both orders, only once for this request.
    function finishAnalysis(){
        const ticket=armed;
        if(!ticket?.ended||!ticket.reply||events.CHARACTER_MESSAGE_RENDERED&&!ticket.rendered)return;
        clearTimeout(ticket.timer);
        armed=null;
        const now=reportTarget();
        if(!now||now.i!==ticket.reply.i||now.chatKey!==ticket.chatKey||now.worldId!==ticket.worldId||
            !analysisMatches(now)||(context().chat[now.i].swipe_id??0)!==ticket.swipe||
            analysisBody(context().chat[now.i].mes)!==ticket.body)return;
        reconcileVariable();
        void recover(false);
    }
    on('CHARACTER_MESSAGE_RENDERED', i=>{
        if(!armed?.reply||armed.reply.i!==Number(i))return;
        armed.rendered=true;
        finishAnalysis();
    });
    on('CHAT_CHANGED', load);
    on('APP_READY', load);
    on('GENERATION_AFTER_COMMANDS', async (type, opts, dryRun) => {
        // The host's token-count preview can run between a real arm and
        // MESSAGE_SENT. A dry run must neither create nor erase that arm.
        if (dryRun) return;
        planningTicket=null;
        storyTurn = false;
        if (!ready() && !await afterRestore()) return;
        if(!['quiet','impersonate'].includes(type)&&!opts?.quiet_prompt)stopAnalysis();
        reconcileVariable();
        storyTurn = [undefined,'','normal','regenerate','swipe','continue'].includes(type) && !opts?.quiet_prompt;
        if(storyTurn&&[undefined,'','normal'].includes(type)&&!opts?.automatic_trigger&&state.adapt&&planningSource)
            planningTicket={id,worldId,index:context().chat.length};
        render();
    });
    on('CHAT_COMPLETION_PROMPT_READY', data => {
        if (!live() || data?.dryRun || !(state.markerUsed || storage?.[KEY]?.atlas?.markerUsed || (state.enabled && state.marker))) return;
        const request = storyTurn && shouldMark();
        prepareScenePrompt(data,request&&!standalone()&&rule());
        if(request&&state.updates&&['missing','separate'].includes(parser.mode)&&Array.isArray(data?.chat)&&data.chat.length){
            clearTimeout(armed?.timer);
            const chat=context().chat;
            armed={chatKey:id,worldId,min:Math.max(0,chat.length-(chat.at(-1)?.is_user?0:1))};
        }
        if (request && !state.markerUsed) {state.markerUsed=true;save();}
    });
    on('GENERATION_ENDED', () => {
        planningTicket=null;
        if(storyTurn)reconcileVariable();
        storyTurn=false;
        if(armed&&!armed.ended){
            const ticket=armed;
            ticket.ended=true;
            ticket.timer=setTimeout(()=>{if(armed===ticket)armed=null},12000);
            ticket.timer.unref?.();
            finishAnalysis();
        }
    });
    on('MESSAGE_SENT', async i => {
        if (!ready() && !await afterRestore()) return;
        if(analysisTask)stopAnalysis();
        const ticket=planningTicket;
        planningTicket=null;
        const update = follow(i);
        // Bound additional wait on the user's send. Late results apply on the next turn.
        if (update) {
            let timer;
            try { await Promise.race([update, new Promise(resolve => { timer = setTimeout(resolve, 1800); })]); }
            finally { clearTimeout(timer); }
        }
        if(!live()||!state.enabled)return;
        const allow=ticket&&ticket.id===id&&ticket.worldId===worldId&&ticket.index===i;
        await prepareSearch(i,!!allow);
    });
    for (const event of ['MESSAGE_RECEIVED','MESSAGE_EDITED','MESSAGE_UPDATED','MESSAGE_SWIPED']) {
        on(event, async i => {
            if (!ready() && !await afterRestore()) return;
            const chat = context().chat;
            if (event==='MESSAGE_SWIPED' || event==='MESSAGE_EDITED') {
                endSurvey();
                dismissed=null;
                if (!active || !matches(chat,active)) cancel();
            }
            if(analysisTask&&!analysisMatches(analysisTask.a))stopAnalysis();
            if(event==='MESSAGE_SWIPED'||event==='MESSAGE_EDITED')parser.note='';
            if(event==='MESSAGE_SWIPED'&&pendingSwipe(chat[i])){render();return;}
            if(event==='MESSAGE_RECEIVED'&&planValid(survey)&&survey.sent?.length&&!survey.reply&&
                !chat[i]?.is_user&&!chat[i]?.is_system&&i===chat.length-1)survey.reply=anchor(chat,i);
            if(event==='MESSAGE_RECEIVED'&&armed&&armed.chatKey===id&&armed.worldId===worldId&&i===chat.length-1&&i>=armed.min){
                armed.reply=reportTarget();
                armed.swipe=chat[i]?.swipe_id??0;
                armed.body=analysisBody(chat[i]?.mes);
            }
            rememberReports(i);
            if (i === chat.length - 1) void follow(i);
            else render();
            if(event==='MESSAGE_RECEIVED')finishAnalysis();
        });
    }
    on('MESSAGE_DELETED', () => {
        if (!ready()) return;
        cancel();
        stopAnalysis();
        endSurvey();
        state.trail = state.trail.filter(r => r.i < context().chat.length);
        state.log = state.log.filter(r => r.i < context().chat.length);
        state.reports=state.reports.filter(r=>r.i<context().chat.length);
        save();
        render();
    });
    on('GENERATION_STOPPED', () => { storyTurn=false; endSurvey();stopAnalysis();cancel(); render(); });
    load();
    return {
        set, scan, clear, refresh, search, showSites, setPoint, pinTarget, applyPin, keepPrevious,addAlias,removeAlias,
        useWorld,plan,depart,arrive,cancelPlan,flush,toggleReport,reviewReport,addReport,
        configurePlanner,analysis,recover:()=>recover(true),cancelRecovery(){stopAnalysis(false,'已取消，未采用返回结果。');render();},
        dismiss() { cancel(); dismissed=row(); render(); },
        restoreChoices() { if (ready() && !searching) { cancel(); dismissed=null;render(); } },
        dispose() {
            disposed = true;
            stopWriting();
            endSurvey(true);
            stopAnalysis(true);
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
