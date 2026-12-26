import { label, meters, valid } from './geo.js';
import {sceneGeometry, nearestAxis} from './spatial.js';
import Pbf from './vendor/pbf.js';
import { VectorTile } from './vendor/vector-tile.js';

// Approximate distances on the local Mercator tangent plane. Negative Y is north.
const DIRECTIONS=['北','东北','东','东南','南','西南','西','西北'];
const land={residential:'住宅区',commercial:'商业区',industrial:'工业用地',retail:'零售商业区',railway:'铁路用地',
    university:'大学用地',hospital:'医院用地',school:'学校用地',military:'军事用地',cemetery:'墓地',bus_station:'客运站用地'};
const cover={wood:'林地',grass:'草地',ice:'冰雪',wetland:'湿地',sand:'沙地',farmland:'农田',rock:'裸岩'};
const waterways={river:'河流',stream:'溪流',canal:'运河',lake:'湖泊',ocean:'海面',reservoir:'水库',dock:'港池'};
const focus=['landuse','landcover','park','water','waterway','water_name','place','transportation_name','transportation','aeroway','mountain_peak'];

export function nearest(lines,x,y,polygon=false){
    let dist=Infinity, dx=0, dy=0, inside=false;
    for(const line of lines){
        for(let i=0;i<line.length;i++){
            const a=line[i], b=line[i+1] || (polygon ? line[0] : a);
            if (polygon && (a.y>y)!==(b.y>y) && x < (b.x-a.x)*(y-a.y)/(b.y-a.y)+a.x) inside=!inside;
            const vx=b.x-a.x, vy=b.y-a.y;
            const f=Math.max(0,Math.min(1,((x-a.x)*vx+(y-a.y)*vy)/(vx*vx+vy*vy||1)));
            const ux=a.x+f*vx-x,uy=a.y+f*vy-y,d=ux*ux+uy*uy;
            if (d<dist){dist=d; dx=ux;dy=uy;}
        }
    }
    return {inside,distance:inside?0:Math.sqrt(dist),direction:DIRECTIONS[(Math.round(Math.atan2(dx,-dy)*4/Math.PI)+8)%8]};
}
function describe(layer,p,inside) {
    const name=label(p['name:zh-Hans']||p['name:zh']||p.name,22);
    const c=p.class;
    if(layer==='landuse' && land[c]) return [inside?'area':'district',land[c]];
    if(layer==='landcover' && cover[c])return ['land',cover[c]];
    if(layer==='park')return ['park',name||'公园绿地'];
    if(layer==='mountain_peak' && name && c!=='ridge')return ['peak',name];
    if(layer==='place' && name && /^(quarter|hamlet|village|neighbourhood|suburb|town|island)$/.test(c))return ['locality',name];
    if(layer==='water_name' && name)return ['waterLabel',name,true];
    if(layer==='water'||layer==='waterway') {
        if(p.brunnel==='tunnel'||(!name&&!waterways[c]))return;
        return [layer==='waterway'&&name?'watercourse':'water',name||waterways[c],true];
    }
    if(layer==='aeroway' && ['runway','aerodrome'].includes(c))return ['air',c==='runway'?'机场跑道':'机场用地',true];
    if(layer==='transportation_name' && name && p.brunnel!=='tunnel' && !/隧道$/.test(name)) {
        if(/^(primary|secondary|tertiary|trunk|motorway)$/.test(c))return ['artery',name];
        if(/^(minor|residential)$/.test(c))return ['road',name];
    }
    if(layer==='transportation'){
        if(p.brunnel==='tunnel')return;
        if(p.brunnel==='bridge' && c!=='rail')return ['bridge','桥梁或高架'];
        if(c==='rail')return ['rail','铁路',true];
        if(c==='motorway'||c==='trunk')return ['main',c==='motorway'?'高速公路':'主干道',true];
    }
}
function collect(bytes,tx,ty,scale,radius,facts,geometry){
    const tile=new VectorTile(new Pbf(bytes));
    for(const layer of focus){
        const bucket=tile.layers[layer];
        if(!bucket)continue;
        const x=tx*bucket.extent,y=ty*bucket.extent,meter=scale/bucket.extent;
        for(let i=0;i<bucket.length;i++){
            const feature=bucket.feature(i);
            const p=feature.properties;
            if(!describe(layer,p,false))continue;
            const lines=feature.loadGeometry();
            const geom=nearest(lines,x,y,feature.type===3);
            const distance=Math.round(geom.distance*meter);
            if (!Number.isFinite(distance)||distance>radius)continue;
            const [kind,name,caution=false]=describe(layer,p,geom.inside);
            if(layer==='waterway'||layer==='water'||layer==='transportation') {
                const local=lines.map(line=>line.map(pt=>({x:(pt.x-x)*meter,y:(pt.y-y)*meter})));
                geometry.add(layer,p,local,feature.type);
            }
            const slot=['waterLabel','watercourse','peak'].includes(kind)?kind+'-'+name:kind;
            const old=facts.get(slot);
            if(!old||distance<old.distance) {
                const fact={kind,name,caution,distance,direction:geom.direction,inside:geom.inside};
                if(feature.type===2 && ['road','artery','rail','watercourse'].includes(kind))fact.axis=nearestAxis(lines,x,y);
                if(kind==='peak' && p.ele!=null && p.ele!=='' && Number.isFinite(Number(p.ele)) && Number(p.ele)>=-500 && Number(p.ele)<9000)
                    fact.height=Math.round(Number(p.ele));
                facts.set(slot,fact);
            }
        }
    }
}
export function formatFacts(facts) {
    const list=[...facts.values()];
    const where=f=>f.inside?'所在范围':f.distance<15?'近旁':f.direction+'约'+meters(f.distance);
    const unique=new Set(),lines=[];
    const used={};
    for(const f of list.sort((a,b)=>a.distance-b.distance || a.name.localeCompare(b.name))){
        if(unique.has(f.name)||(used[f.kind]||0)>=2)continue;
        unique.add(f.name);
        used[f.kind]=(used[f.kind]||0)+1;
        const detail=f.height!=null?'（峰顶海拔'+f.height+'米）':f.axis&&f.kind!=='rail'?'（局部'+f.axis+'走向）':'';
        const basis=f.kind==='watercourse'?'水道线':f.kind==='waterLabel'||f.kind==='locality'?'标注点':'';
        lines.push({...f,text:where(f)+' · '+f.name+basis+detail});
    }
    return lines.slice(0,20);
}
export function tileWindow(point,range){
    const radius=Math.min(range,1000);
    const lat=point.lat*Math.PI/180;
    const circumference=40075016.7*Math.cos(lat);
    // At most 2 × 2 adjacent tiles for the local scene, even if the POI range is very wide.
    const z=Math.min(14,Math.floor(Math.log2(circumference/(radius*2.05))));
    const n=2**z, scale=circumference/n;
    const cx=(point.lon+180)/360*n,cy=(1-Math.asinh(Math.tan(lat))/Math.PI)/2*n;
    const tiles=[];
    for(let x=Math.floor(cx-radius/scale);x<=Math.floor(cx+radius/scale);x++){
        for(let y=Math.floor(cy-radius/scale);y<=Math.floor(cy+radius/scale);y++){
            if (y>=0&&y<n)tiles.push({x:(x+n)%n,y,z,tx:cx-x,ty:cy-y});
        }
    }
    return {scale,radius,tiles};
}

export function createEnvironment(request=fetch) {
    const cache=new Map();
    let metadata;
    const base='https://tiles.openfreemap.org/planet';
    async function read(url,signal){
        const response=await request(url,{credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',
            signal:AbortSignal.any([signal,AbortSignal.timeout(6500)])});
        if(!response.ok)throw Error('地图数据暂不可用');
        return response;
    }
    return {
        clear(){cache.clear();metadata=null;},
        async get(point,range,signal,{force=false}={}){
            if(!valid(point))return [];
            if(!metadata||metadata.until<Date.now()){
                const data=await (await read(base,signal)).json();
                const pattern=data.tiles?.[0];
                if(!/^https:\/\/tiles\.openfreemap\.org\/planet\/[\w.-]+\/\{z\}\/\{x\}\/\{y\}\.pbf$/.test(pattern))throw Error('底图服务地址已变化');
                signal.throwIfAborted();
                metadata={pattern,until:Date.now()+3600000};
            }
            const {radius,tiles,scale}=tileWindow(point,range);
            const facts=new Map(), geometry=sceneGeometry(point,radius);
            const result=await Promise.allSettled(tiles.map(async t=>{
                const url=metadata.pattern.replace('{z}',t.z).replace('{x}',t.x).replace('{y}',t.y);
                let bytes=force?null:cache.get(url);
                if(!bytes){
                    bytes=new Uint8Array(await (await read(url,signal)).arrayBuffer());
                    signal.throwIfAborted();
                    if(bytes.byteLength>3*1024*1024)throw Error('单块地图过大');
                    if(cache.size>=10)cache.delete(cache.keys().next().value);
                    cache.set(url,bytes);
                }
                collect(bytes,t.tx,t.ty,scale,radius,facts,geometry);
            }));
            signal.throwIfAborted();
            if(result.every(r=>r.status==='rejected'))throw Error('未能读取附近地理数据');
            const resultData={lines:formatFacts(facts),partial:result.some(r=>r.status==='rejected'),radius};
            // This callback is consumed by the session and never persisted.
            return {...resultData,relate:geometry.relate};
        },
    };
}
