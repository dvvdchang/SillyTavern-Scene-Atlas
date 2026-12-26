// Optional numeric Mapzen Terrarium samples. No inference from cartographic
// colours, satellite photos or custom illustrations. See THIRD_PARTY.md.
import {clamp,meters,valid} from './geo.js';

const compass=['北','东北','东','东南','南','西南','西','西北'];
const round5=n=>Math.round(n/5)*5;
const wrap=(x,n)=>(x%n+n)%n;
export function decodeMeters(red,green,blue,alpha) {
    const m=red*256+green+blue/256-32768;
    return alpha===255 && Number.isFinite(m) && m>=-500 && m<=9000?m:null;
}
function median(values) {
    const sorted=values.filter(Number.isFinite).sort((a,b)=>a-b);
    if(sorted.length<3)return null;
    const middle=sorted.length>>1;
    return sorted.length%2?sorted[middle]:(sorted[middle-1]+sorted[middle])/2;
}
function gridPoint(p,n) {
    return {x:n*(p.lon+180)/360,y:(1-Math.asinh(Math.tan(p.lat*Math.PI/180))/Math.PI)*n/2};
}

export function terrainWindow(point,range) {
    const radius=clamp(range||500,100,1000);
    const circumference=40075016.7*Math.cos(point.lat*Math.PI/180);
    const z=clamp(Math.floor(Math.log2(circumference/(radius*2.25))),0,13);
    const n=2**z,scale=circumference/n, center=gridPoint(point,n),tiles=[];
    const span=radius/scale;
    for(let x=Math.floor(center.x-span);x<=Math.floor(center.x+span);x++){
        for(let y=Math.floor(center.y-span);y<=Math.floor(center.y+span);y++){
            if(y>=0&&y<n)tiles.push({x:wrap(x,n),y,z});
        }
    }
    return {radius,scale,center,n,tiles};
}

export function terrainProfile(raw,ring,radius) {
    if(!Number.isFinite(raw))return null;
    const center=round5(raw), heights=ring.map(m=>Number.isFinite(m)?round5(m):null);
    const slopes=heights.map((h,i)=>({direction:compass[i],delta:h===null?null:h-center})).filter(v=>v.delta!==null);
    const ordered=slopes.slice().sort((a,b)=>b.delta-a.delta);
    const high=ordered[0], low=ordered.at(-1);
    // In flat areas do not turn small DEM fluctuations into a slope claim.
    const changes=[];
    if(high?.delta>=25)changes.push(high.direction+'高约'+high.delta+'米');
    if(low?.delta<=-25)changes.push(low.direction+'低约'+(-low.delta)+'米');
    const text='地表海拔约'+center+'米'+(changes.length?'，约'+meters(radius)+'处'+changes.join('、'):'');
    return {center,heights,radius,text,partial:ordered.length!==8};
}

async function decodeTile(blob) {
    if(blob.size>700000)throw Error('高程图块过大');
    const bitmap=await createImageBitmap(blob,{colorSpaceConversion:'none',premultiplyAlpha:'none'});
    try {
        if(bitmap.width!==256 || bitmap.height!==256)throw Error('高程图块尺寸不符');
        const canvas=document.createElement('canvas');
        canvas.width=canvas.height=256;
        const ctx=canvas.getContext('2d',{willReadFrequently:true});
        ctx.drawImage(bitmap,0,0);
        const bytes=ctx.getImageData(0,0,256,256).data;
        return (x,y)=>{
            const i=(y*256+x)*4;
            return decodeMeters(bytes[i],bytes[i+1],bytes[i+2],bytes[i+3]);
        };
    }finally{bitmap.close();}
}

export function createRelief(request=fetch,decode=decodeTile) {
    const cache=new Map();
    async function read(tile,signal,force) {
        const key=tile.z+'/'+tile.x+'/'+tile.y;
        let pixels=cache.get(key);
        if(!pixels||force) {
            const response=await request('https://s3.amazonaws.com/elevation-tiles-prod/terrarium/'+key+'.png',{
                signal:AbortSignal.any([signal,AbortSignal.timeout(6300)]),credentials:'omit',referrerPolicy:'no-referrer',redirect:'error'
            });
            if(!response.ok || !/^image\/png\b/i.test(response.headers.get('content-type')||''))throw Error('无地表高程数据');
            pixels=await decode(await response.blob());
            signal.throwIfAborted();
            if(cache.size>=12)cache.delete(cache.keys().next().value);
            cache.set(key,pixels);
        }
        return [tile.x+'/'+tile.y,pixels];
    }
    return {
        clear(){cache.clear();},
        async get(point,range,signal,{force=false}={}) {
            if(!valid(point))throw Error('无效坐标');
            const {center,radius,n,scale,tiles}=terrainWindow(point,range);
            const reads=await Promise.allSettled(tiles.map(t=>read(t,signal,force)));
            signal.throwIfAborted();
            const available=new Map(reads.filter(r=>r.status==='fulfilled').map(r=>r.value));
            function at(x,y){
                const a=Math.floor(x),b=Math.floor(y);
                return available.get(wrap(a,n)+'/'+b)?.(Math.floor((x-a)*256),Math.floor((y-b)*256));
            }
            function sample(pos) {
                const values=[];
                for(let dx=-1;dx<=1;dx++)for(let dy=-1;dy<=1;dy++)values.push(at(pos.x+dx/256,pos.y+dy/256));
                return median(values);
            }
            const span=round5(radius*.84);
            const ring=compass.map((_,i)=>median([-.16,0,.16].map(delta=>{
                const angle=i*Math.PI/4+delta;
                return sample({x:center.x+Math.sin(angle)*span/scale,y:center.y-Math.cos(angle)*span/scale});
            })));
            const profile=terrainProfile(sample(center),ring,span);
            if(!profile)throw Error('当前位置无可靠的地表高程');
            profile.partial ||= available.size<tiles.length;
            return {profile,heightAt:p=>{const height=sample(gridPoint(p,n));return height===null?null:round5(height);}};
        },
    };
}
