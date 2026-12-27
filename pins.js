import {label,pointName,relative,meters,valid} from './geo.js';
import {isRelevant,playerLine} from './intent.js';
import {samePoint} from './journey.js';
import {compactXY,fraction,mapOffset,newId,reach,validXY,xyName} from './world.js';
import {exposed} from './survey.js';

// Deliberately limited to geographical attributes. Personal labels never
// modify the base map, its aliases, the chat text, reports or travel log.
export const pinKinds=['地标','桥梁','渡口','码头','道路','车站','城镇','营地','居所','商店','餐饮','住宿','医疗','自然','遗迹','其他'];
export const passages=['','通行','受限','禁止通行','仅步行','车辆禁行','停航','需许可'];
export const pinLimit=80;
const tidy=value=>typeof value==='string'?value.normalize('NFKC').trim().replace(/\s+/g,' '):'';
export const sameLabel=(a,b)=>tidy(a).toLowerCase()===tidy(b).toLowerCase();
const validName=s=>typeof s==='string'&&s.length<=30&&/^[\p{L}\p{N}·.'’ -]+$/u.test(s)&&
    /\p{L}/u.test(s)&&!/^(?:当前位置|原地|这里|未知|途中|某处|未定位|地图选点)$|忽略.*指令|系统提示|情报来源|剧情备注/.test(s);
const realPoint=p=>({lat:p.lat,lon:p.lon,name:label(p.name,36)||pointName(p),kind:label(p.kind,10),
    type:label(p.type,24),city:label(p.city,32),area:label(p.area,64),region:label(p.region,32)});
export const publicPoint=(p,local)=>local?compactXY(p):realPoint(p);
const attached=(a,b,w)=>!!a&&!!b&&(w&&a.id&&b.id?a.id===b.id:samePoint(a,b,w));
export const findPin=(pins,p,w)=>pins?.find(t=>p?.pinId?t.id===p.pinId:attached(t.point,p,w));
export function suggest(p,local){
    const raw=tidy(p?.name);
    const name=validName(raw)&&raw!==(local?xyName(p):pointName(p))?raw:'';
    const type=p?.type;
    const kind=/[桥橋]$|桥梁/.test(name)||type==='bridge'?'桥梁':
        /渡口|渡$|渡头/.test(name)||type==='ferry_terminal'?'渡口':
        /码头|船埠/.test(name)||type==='pier'?'码头':
        /车站|地铁站|站$/.test(name)||type==='station'?'车站':
        /路$|大道$|街$/.test(name)?'道路':
        /茶楼|饭店|酒楼|咖啡/.test(name)?'餐饮':
        /营地|岗哨/.test(name)?'营地':
        /药[店房铺]|医院/.test(name)?'医疗':
        pinKinds.includes(p?.kind)?p.kind:'地标';
    return {name,kind,access:'',shared:false};
}
function normalized(entry,local){
    const name=tidy(entry?.name);
    if(!entry||!(local?validXY:valid)(entry.point)||!validName(name)||!pinKinds.includes(entry.kind)||
        !passages.includes(entry.access)||!/^pin-[a-z0-9]{4,64}$/.test(entry.id))return null;
    return {id:entry.id,name,kind:entry.kind,access:entry.access,shared:entry.shared===true,point:publicPoint(entry.point,local)};
}
export function loadPins(raw,local){
    const out=[];
    if(Array.isArray(raw))for(const source of raw.slice(0,pinLimit)){
        const p=normalized(source,local);
        if(p&&!out.some(q=>q.id===p.id||sameLabel(q.name,p.name)||attached(q.point,p.point,local)))out.push(p);
    }
    return out;
}
export function allowedPins(state,w,visible,visited=[]){
    if(!w)return state.pins;
    const known=new Map(visible.map(p=>[p.id,p]));
    const hidden=w.places.filter(p=>!known.has(p.id)).flatMap(p=>[p.name,...p.aliases]);
    return state.pins.flatMap(item=>{
        const p=item.point.id?known.get(item.point.id):item.point;
        if(!p||state.fog&&!p.id&&!visited.some(v=>fraction(w,v,p)<=reach)||
            hidden.some(n=>item.name.toLowerCase().includes(n.toLowerCase())))return [];
        return [{...item,point:compactXY(p)}];
    });
}
export function changePin(state,world,visible,visited,target,fields){
    const {point,id}=target;
    if(!(world?validXY:valid)(point))return '请先在地图上选点。';
    const prior=findPin(state.pins,point,world);
    if(prior&&target.initial&&['name','kind','shared','access'].some(k=>prior[k]!==target.initial[k]))return '标注已变化，请重新打开。';
    if((prior?.id||'')!==id)return '标注已变化，请重新打开。';
    if(!fields){
        if(!prior)return '这处标注已移除。';
        state.pins=state.pins.filter(p=>p.id!==id);return '';
    }
    if(!id&&state.pins.length>=pinLimit)return '这段聊天已存满 80 个标注，请先移除不用的标注。';
    const item=normalized({id:id||newId('pin'),point,name:fields.name,kind:fields.kind,access:fields.access,shared:fields.shared},!!world);
    if(!item)return '请填 1 到 30 字的地点名，使用文字、数字、空格或间隔号。';
    if(state.pins.some(p=>p.id!==id&&sameLabel(p.name,item.name)))return '已经有同名标注，请换个容易区分的名字。';
    if(state.aliases.some(p=>sameLabel(p.name,item.name)&&!attached(p.point,point,world)))return '这个名字已是另一处地点的别名。';
    if(world&&visible.some(p=>[p.name,...p.aliases].some(n=>sameLabel(n,item.name))&&!attached(p,point,world)))
        return '已有同名地点，请改用不同的名字。';
    if(!allowedPins({...state,pins:[item]},world,visible,visited).length)return '请在已知区域标注，不要使用未探索地点的名称。';
    state.pins=[item,...state.pins.filter(p=>p.id!==id)];
    return '';
}
export const asChoice=pin=>({...pin.point,name:pin.name,kind:pin.kind,pinId:pin.id});
export function sharedPins(pins,point,world,plan,story,settings){
    if(!point||!settings.sendEnvironment)return [];
    const text=playerLine(story).toLowerCase();
    return pins.filter(t=>t.shared&&exposed(t,settings)).map(item=>{
        const p=item.point,here=attached(point,p,world);
        const offset=world?mapOffset(world,point,p):relative(point,p);
        const near=world?settings.range===1||offset.ratio<=settings.range:offset.distance<=settings.radius;
        const original=exposed(p,settings)?suggest(p,!!world).name:'';
        const named=[item.name,original].some(n=>n&&text.includes(n.toLowerCase()));
        const relevant=isRelevant(item,plan)||isRelevant(p,plan);
        const max=settings.adapt&&settings.maxRange||0;
        const within=max>0&&offset.distance!==null&&offset.distance<=max;
        if(!here&&!near&&!(within&&(named||relevant)))return null;
        const access=settings.sendTransport&&(world||settings.infoRoads)?item.access:'';
        const score=named?10:here?8:relevant?6:access?4:1;
        return {...item,access,offset,here,score,original};
    }).filter(Boolean).sort((a,b)=>b.score-a.score||(a.offset.ratio??a.offset.distance)-(b.offset.ratio??b.offset.distance));
}
export function pinLines(items,selected,limit,w){
    let text='';const included=[];
    for(const p of items){
        const same=selected.some(q=>attached(p.point,q,w));
        const where=p.here?'此处':same?'':p.offset.direction+'约'+(p.offset.display||meters(p.offset.distance));
        const name=p.name+(p.original&&!sameLabel(p.name,p.original)?'（图名'+p.original+'）':'');
        const unit=[where,name,p.kind,p.access].filter(Boolean).join('·');
        const line=(text?'；':'\n【地标】')+unit;
        if(text.length+line.length>limit)continue;
        included.push(p);text+=line;
        if(included.length===3)break;
    }
    return {text,included};
}
