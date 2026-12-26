import {label, meters, relative, valid} from './geo.js';
import {mapOffset, validXY, pointIn, speeds} from './world.js';

export const maxEvents=512;
export const isPoint=(p,w)=>w?validXY(p):valid(p);
export function samePoint(a,b,w) {
    if (!isPoint(a,w)||!isPoint(b,w)) return false;
    if (!w) return relative(a,b).distance<=3;
    return a.id && b.id ? a.id===b.id : Math.abs(a.x-b.x)+Math.abs(a.y-b.y)<1e-6;
}
export function bearing(w,a,b) {
    if (w) return mapOffset(w,a,b);
    const info=relative(a,b);
    return {...info,display:meters(info.distance)};
}
export function durationText(hours) {
    if (!Number.isFinite(hours)) return '耗时未知';
    const m=Math.max(1,Math.round(hours*60));
    return (m>=60?Math.floor(m/60)+'小时':'') + (m%60?m%60+'分':'');
}

// Author-provided connections are bidirectional. Search only revealed nodes:
// a shortcut via an unknown place would disclose it to the player.
function connections(world,from,to,known) {
    if (!from.id||!to.id||!world.routes.length) return [];
    const nodes=new Map(known.map(p=>[p.id,p]));
    nodes.set(from.id,from);nodes.set(to.id,to);
    const adjacency=new Map([...nodes.keys()].map(id=>[id,[]]));
    for(const r of world.routes) {
        if(!nodes.has(r.from)||!nodes.has(r.to))continue;
        adjacency.get(r.from).push({...r});
        adjacency.get(r.to).push({...r,from:r.to,to:r.from});
    }
    const seen=new Set(),previous=new Map(),distance=new Map([[from.id,0]]);
    while(true) {
        let next, min=Infinity;
        for (const [id,d] of distance) if (!seen.has(id) && d<min) { min=d;next=id; }
        if (!next || next===to.id) break;
        seen.add(next);
        for (const edge of adjacency.get(next)) {
            const d=min+edge.km;
            if (d>=(distance.get(edge.to)??Infinity)) continue;
            previous.set(edge.to,edge);
            distance.set(edge.to,d);
        }
    }
    const legs=[];
    for(let end=to.id;previous.has(end);) {
        const r=previous.get(end);
        legs.unshift({...r,from:nodes.get(r.from),to:nodes.get(r.to),hours:r.hours??r.km/speeds[r.mode],fixed:r.hours!=null});
        end=r.from;
    }
    return legs;
}
export function routeFor(w,from,to,mode='步行',speed,known=[],direct=false) {
    if(!isPoint(from,w)||!isPoint(to,w)||samePoint(from,to,w))return null;
    const offset=bearing(w,from,to);
    const legs=w && !direct ? connections(w,from,to,known):[];
    if (legs.length) return {from,to,legs,offset,authored:true,
        km:legs.reduce((sum,leg)=>sum+leg.km,0),hours:legs.reduce((sum,leg)=>sum+leg.hours,0)};
    const km=offset.distance===null?null:offset.distance/1000;
    if (!Object.hasOwn(speeds,mode)) mode='步行';
    if (!Number.isFinite(speed) || speed<=0 || speed>1e5) speed=speeds[mode];
    return {from,to,offset,mode,speed,legs:[],authored:false,km,hours:km===null?null:km/speed};
}

function stageRecord(stages) {
    return {authored:true,modes:[...new Set(stages.map(s=>s.mode))].join('、'),
        km:stages.reduce((n,s)=>n+s.km,0),hours:stages.reduce((n,s)=>n+s.hours,0)};
}

export function tripRecord(route) {
    if (!route.authored) return {authored:false,modes:route.mode,km:route.km,hours:route.hours};
    const record=stageRecord(route.legs);
    // Save only node ids and the estimates at departure. A later map edit
    // must not recalculate journeys that have already been made.
    if(route.legs.length>1)record.stages=route.legs.map(l=>({to:l.to.id,mode:l.mode,km:l.km,hours:l.hours}));
    return record;
}

function reached(plan,p,w) {
    if (!plan) return {plan:null,travel:null};
    const underway=plan.started||plan.transfer;
    if (samePoint(p,plan.to,w)) return {plan:null,travel:underway?plan.estimate:null};
    const stages=plan.estimate?.stages;
    const i=w && underway && p.id && Array.isArray(stages) ? stages.findIndex(s=>s?.to===p.id) : -1;
    if (i>=0 && i<stages.length-1) {
        const remaining=stages.slice(i+1);
        return {travel:stageRecord(stages.slice(0,i+1)),
            plan:{...plan,started:false,transfer:true,estimate:{...stageRecord(remaining),stages:remaining}}};
    }
    // Arriving off route or before departure is not evidence of a completed leg.
    return {plan:{...plan,started:false,transfer:false,estimate:null},travel:null};
}

// Only confirmed anchors contribute to distance. Repeated provider callbacks,
// plans, previews and a changed swipe must not create phantom journeys.
export function travelLog(events,w) {
    const stops=[],ids=new Map();
    let km=w && !w.widthKm?null:0, plan=null, routesKm=0, routesHours=0;
    for (const item of events) {
        if (Object.hasOwn(item,'plan')) {
            plan=item.plan && isPoint(item.plan.to,w)?{...item.plan,to:pointIn(w,item.plan.to)}:null;
            continue;
        }
        const p=pointIn(w,item.point);
        if (!isPoint(p,w)) continue;
        const last=stops.at(-1)?.point;
        if (samePoint(last,p,w)) continue;
        const arrival=reached(plan,p,w);
        const travel=last?arrival.travel:null;
        plan=arrival.plan;
        const leg=last?bearing(w,last,p):null;
        if(km!==null && leg)km+=leg.distance/1000;
        if(travel?.authored && Number.isFinite(travel.km) && Number.isFinite(travel.hours)) {
            routesKm+=travel.km;
            routesHours+=travel.hours;
        }
        const key=w?p.id||p.x.toFixed(5)+'/'+p.y.toFixed(5):p.lat.toFixed(5)+'/'+p.lon.toFixed(5);
        ids.set(key,p);
        stops.push({point:p,i:item.i,leg,travel});
    }
    return {stops,unique:ids.size,visited:[...ids.values()],km,routesKm,routesHours,plan};
}

export function tripHint(route,moving,limit,transfer=false) {
    const state=moving?'【行旅途中 · 尚未抵达】':transfer?'【行旅计划 · 中转停留】':'【行旅计划 · 未出发】';
    const dest=label(route.to.name,30), from=label(route.from.name,30);
    const path=[from,...(route.authored?route.legs.map(l=>label(l.to.name,30)):[dest])].join(' → ');
    const distance=route.km===null?route.offset.display:(route.authored?'路程':'直线')+meters(Math.round(route.km*1000));
    const time=route.hours===null?'':'，预计'+durationText(route.hours);
    const tips=[];
    const timetable=route.legs.some(l=>['乘船','列车','飞行'].includes(l.mode));
    const wait=timetable?'。班次和等候时间未知，勿编造具体时刻。':'';
    if(route.legs.length>1) {
        const legs=route.legs.map(l=>label(l.to.name,30)+'（'+l.mode+meters(Math.round(l.km*1000))+'，'+(l.fixed?'':'约')+durationText(l.hours)+'）');
        const detailed=state+[from,...legs].join(' → ')+'，'+distance+time;
        const times=state+from+route.legs.map(l=>' → '+label(l.to.name,30)+'（'+(l.fixed?'':'约')+durationText(l.hours)+'）').join('');
        tips.push(detailed+wait,detailed,times+wait,times);
    }
    const modes=route.authored?[...new Set(route.legs.map(l=>l.mode))].join('、'):route.mode;
    const aboard=route.legs.length===1 && timetable && route.hours!==null
        ? '，'+(modes==='乘船'?'船上':'乘行')+'用时约'+durationText(route.hours)+'，不含等候' : time;
    const full=state+path+'，'+modes+'，'+distance+aboard;
    tips.push(full+wait,full,state+path);
    if(route.legs.length>1)tips.push(state+'下一站'+label(route.legs[0].to.name,30)+'，终点'+dest);
    tips.push(state+'前往'+dest);
    return tips.find(s=>s.length<=limit)||'';
}
