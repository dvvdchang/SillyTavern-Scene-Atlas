// Local plane in metres. X points east and Y points south. Keep tile geometry
// ephemeral: only small, point-specific relations go into a chat.
import {label,relative,coordinateKey} from './geo.js';

export const relations=(links,p)=>links?.[coordinateKey(p)];
const square=d=>d*d;
const dist=(a,b)=>Math.sqrt(square(a.x-b.x)+square(a.y-b.y));
const origin={x:0,y:0};
function xy(a,b) {
    const m=Math.PI*6371000/180;
    return {x:((b.lon-a.lon+540)%360-180)*m*Math.cos(a.lat*Math.PI/180),y:(a.lat-b.lat)*m};
}
export function segmentHit(a,b,c,d) {
    const abx=b.x-a.x,aby=b.y-a.y,cdx=d.x-c.x,cdy=d.y-c.y;
    const den=abx*cdy-aby*cdx;
    if (Math.abs(den)<1e-7) return null;
    const t=((c.x-a.x)*cdy-(c.y-a.y)*cdx)/den, u=((c.x-a.x)*aby-(c.y-a.y)*abx)/den;
    if (t<=0 || t>=1 || u<0 || u>1)return null;
    return {x:a.x+t*abx,y:a.y+t*aby};
}
function axis(a,b) {
    const k=Math.round(Math.atan2(b.x-a.x,a.y-b.y)*4/Math.PI);
    return ['南北','东北—西南','东西','西北—东南'][(k%4+4)%4];
}

export function sceneGeometry(point,radius) {
    const named=[],shores=[],bridges=[],rail=[],mains=[];
    let total=0;
    function add(layer,p,lines,type) {
        const name=label(p['name:zh-Hans']||p['name:zh']||p.name,22);
        const c=p.class;
        const bucket=layer==='waterway' && type===2 && name && ['river','canal','stream'].includes(c) ? named :
            layer==='water' && type===3 && ['river','canal','lake','reservoir','ocean','dock'].includes(c)?shores:
            layer!=='transportation'||type!==2?null:
            p.brunnel==='bridge' && ['primary','secondary','tertiary','minor','service','path','pedestrian','motorway','trunk'].includes(c)?bridges:
            !p.brunnel && c==='rail'?rail:!p.brunnel && c==='motorway'?mains:null;
        if (!bucket || p.brunnel==='tunnel')return;
        for(const line of lines) {
            for(let i=1;i<line.length;i++) {
                if(total>=12000 || bucket.length>=4000)return;
                const a=line[i-1],b=line[i];
                if(Math.min(a.x,b.x)>radius || Math.max(a.x,b.x)<-radius || Math.min(a.y,b.y)>radius || Math.max(a.y,b.y)<-radius)continue;
                if(a.x===b.x&&a.y===b.y)continue;
                bucket.push({a,b,name});total++;
            }
        }
    }
    function relate(places) {
        const links=Object.create(null);
        const nearby=places.filter(p=>Number.isFinite(p?.lat)&&Number.isFinite(p?.lon)).map(p=>({p,q:xy(point,p)}))
            .filter(v=>dist(v.q,origin)<=radius+1);
        const bridgePins=nearby.filter(v=>v.p.type==='bridge'||/(?:桥|橋|[bB]ridge)$/.test(v.p.name));
        const spans=new Map();
        const candidates=new Map();
        // A bridge near the player alone is insufficient. Its line must
        // actually cross a named watercourse in this sample.
        for(const f of named) {
            for(const b of bridges) {
                const hit=segmentHit(b.a,b.b,f.a,f.b);
                if(!hit)continue;
                const distance=dist(hit,origin);
                if(distance>radius)continue;
                const close=bridgePins.map(v=>({p:v.p,gap:dist(v.q,hit)})).filter(v=>v.gap<60).sort((a,b)=>a.gap-b.gap);
                const nearest=close[0];
                const distinct=close.find(v=>v.p.name!==nearest?.p.name);
                const pin=nearest&&(!distinct||distinct.gap-nearest.gap>15)?nearest.p:null;
                if(pin&&nearest.gap<=45&&(!b.name||b.name===pin.name)) {
                    // A named attraction and its bridge structure can be
                    // separate map features less than a metre apart. Give
                    // both the same evidence without joining distant names.
                    for(const {p,gap} of close){
                        if(p.name!==pin.name||gap>45||relative(pin,p).distance>8)continue;
                        const id=coordinateKey(p);
                        if(!spans.has(id))spans.set(id,new Set());
                        spans.get(id).add(f.name);
                    }
                }
                if((candidates.get(f.name)?.distance??Infinity)<=distance)continue;
                const loc=pin||{lat:point.lat-hit.y/111195,lon:point.lon+hit.x/(111195*Math.cos(point.lat*Math.PI/180))};
                const near=relative(point,loc);
                candidates.set(f.name,{name:label(pin?.name,22)||b.name||'跨水桥位',...near});
            }
        }
        // A nearby name by itself is insufficient. Refuse ambiguous
        // names and confluences; never treat a crossing as an open route.
        for(const [id,waters] of spans)if(waters.size===1)links[id]={spans:[...waters][0]};
        for (const {p,q} of nearby) {
            if(dist(q,origin)<12 || bridgePins.some(v=>v.p===p))continue;
            function crossing(data) {
                for(const edge of data){
                    const hit=segmentHit(origin,q,edge.a,edge.b);
                    if (hit&&dist(hit,origin)>4&&dist(hit,q)>4) return edge;
                }
                return null;
            }
            const river=crossing(named);
            const info={};
            if(river) {
                info.water=river.name;
                const bridge=candidates.get(river.name);
                if(bridge)info.bridge=bridge;
            }else if(crossing(shores))info.water='水域边界';
            if(crossing(rail))info.rail=true;
            if(crossing(mains))info.motorway=true;
            if (Object.keys(info).length)links[coordinateKey(p)]=info;
        }
        return links;
    }
    return {add,relate};
}

export function nearestAxis(lines,x,y) {
    let best=Infinity, result='';
    for(const line of lines)for(let i=1;i<line.length;i++) {
        const a=line[i-1],b=line[i],dx=b.x-a.x,dy=b.y-a.y;
        if(dx===0&&dy===0)continue;
        const t=Math.max(0,Math.min(1,((x-a.x)*dx+(y-a.y)*dy)/(dx*dx+dy*dy)));
        const d=square(a.x+t*dx-x)+square(a.y+t*dy-y);
        if(d<best){best=d;result=axis(a,b);}
    }
    return result;
}
