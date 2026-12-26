import {label, relative, valid} from './geo.js';

const aliases = new Map([
    ['东京','東京'],['东京站','東京'],['东京车站','東京'],['東京駅','東京'],
    ['涩谷','渋谷'],['涩谷站','渋谷'],['新宿站','新宿'],['大阪站','大阪'],
    ['秋叶原','秋葉原'],['秋叶原站','秋葉原'],['京都站','京都'],['池袋站','池袋'],
    ['巴黎','Paris'],['伦敦','London'],['纽约','New York'],['首尔','서울'],
]);
const cities='北京 上海 天津 重庆 深圳 广州 杭州 南京 宁波 厦门 苏州 武汉 成都 大连 哈尔滨 长沙 青岛 西安 香港 澳门 台北 东京 大阪 京都 首尔 伦敦 巴黎 纽约'.split(' ');
const norm=s=>label(s).replace(/[\s·]/g,'').toLowerCase();
export const isStation=p=>/^(station|train_station|bus_station|halt)$/.test(p.type);
const isCity=p=>/^(city|town|province|state|administrative|municipality)$/.test(p.type);
const trainEnd=/[站駅]$/;
const typeNames={station:'轨道站',train_station:'火车站',bus_station:'汽车站',bus_stop:'公交站',stop:'站点',park:'公园',square:'广场',city:'城市',district:'城区',village:'村落',airport:'机场',aerodrome:'机场',street:'街道',subway_entrance:'地铁口',platform:'站台',parking:'停车场',pedestrian:'步行区'};
export const kindName=p=>typeNames[p.type]||p.kind||'地点';
const cleanCity=str=>str?.replace(/[市]$/,'').replace(/東京都$/,'東京')||'';
const cityIn=(point,name)=>[point.city,point.area,point.region].some(a=>norm(a).includes(norm(aliases.get(name)||name)) || norm(a).includes(norm(name)));

export function cityOf(p) {
    if (!p) return '';
    const parts=[p.city,...String(p.area||'').split(' · '),p.name].filter(x=>typeof x==='string'&&x);
    for(const s of parts){
        if (/^[\p{L}]{2,8}市$/u.test(s)) return cleanCity(s);
        const known=cities.find(c=>s===c || s===c+'市'||(c==='东京' && s==='東京都'));
        if(known)return known;
    }
    return p.city && !/[区县镇村]$/.test(p.city)? label(p.city,20):'';
}

// These details describe an area of a station. They do not locate an individual gate.
export const stationArea=value=>/^(?:(?:[东西南北]{1,2}|[A-Z]?\d{1,2}号?)?(?:出站口|进站口|出口|入口|候车厅|候车室|站台|检票口|售票厅|安检口)|[东西南北]{1,2}口)$/.test(value);
export function stationParts(name) {
    const text=label(name);
    const parts=text.match(/^(.{2,32}?[站駅])\s*(?:的|·|-|—)?\s*(?:\(([^()]+)\)|(.+))$/u);
    const detail=parts?.[2]||parts?.[3];
    if (detail && stationArea(detail)) return {base:parts[1],detail};
    return trainEnd.test(text) && text.length>=3 ? {base:text,detail:''} : null;
}
export function knownStation(point) {
    if (!point) return false;
    if (isStation(point)) return true;
    const base=trainEnd.test(point.name)?point.name:point.name+'站';
    return sameStation(point,{base});
}

export function sameStation(point,station) {
    if (!point || !station || (point.type && !isStation(point))) return false;
    const base=norm(station.base), name=norm(point.name);
    if (base===name) return true;
    if (base.slice(0,-1)!==name) return false;
    if (isStation(point)) return true;
    // Older saves lost type when the user selected e.g. 杭州东. Require the city
    // and a directional suffix so an old city pin can never stand for 杭州站.
    const city=cityOf(point);
    return !point.type && !!city && name.startsWith(norm(city)) && /^[东西南北]{1,2}$/.test(name.slice(norm(city).length));
}

// Keep "上海南站" intact. A major station often includes its city's name.
export function splitPlace(input,origin) {
    const raw=label(input,48).replace(/[·/，,]+/g,' ').trim();
    const remembered=cityOf(origin);
    const explicit=raw.match(/^([\u3400-\u9fff]{2,6}?)市\s*(.{2,})$/);
    const prefix=[...cities,remembered].filter(Boolean).find(c=>raw.startsWith(c)&&raw.length>=c.length+2);
    const separate=prefix && (!trainEnd.test(raw)||raw[prefix.length]===' '||/[区县]/.test(raw.slice(prefix.length)));
    const city=explicit?.[1]||(separate?prefix:'');
    const rest=(explicit?.[2]||(city?raw.slice(city.length):raw)).trim();
    const district=rest.match(/^([\u3400-\u9fff]{2,5}?[区县])\s*(.{2,})$/);
    const name=district?.[2]||rest;
    const target=aliases.get(name)||name;
    const query=[city && (aliases.get(city)||city),district?.[1],target].filter(Boolean).join(' ');
    const bias=valid(origin)&&(!city||cityIn(origin,city)) && !(prefix&&!separate&&remembered&&prefix!==remembered)
        && !(cities.includes(name)&&remembered&&name!==remembered);
    return {raw,city,district:district?.[1],name,target,query,bias};
}
export const lookupName=(name,origin)=>splitPlace(name,origin).query;
export function searchParams(input,origin) {
    const info=splitPlace(input,origin);
    const params={q:info.query,limit:8};
    if (info.bias) Object.assign(params,{lat:origin.lat.toFixed(3),lon:origin.lon.toFixed(3),zoom:12,location_bias_scale:0.35});
    return params;
}
function typeScore(name,p) {
    if (trainEnd.test(name)) return isStation(p) ? 5 : -1;
    if (/^(steps|footway|service|platform|path|bus_stop|stop|parking|subway_entrance)$/.test(p.type)) return -1;
    if (/(广场|公园|花园)$/.test(name)) {
        if (/^(park|garden|square|recreation_ground)$/.test(p.type))return 5;
        if (p.type==='pedestrian')return 1;
        if (isStation(p))return -1;
    }
    if (/机场$/.test(name)) return p.type==='aerodrome'?5:isStation(p)?-1:0;
    if (/医院$/.test(name))return p.type==='hospital'?5:isStation(p)?-1:0;
    if (cities.includes(name))return isCity(p)?5:/^(district|suburb|quarter|neighbourhood)$/.test(p.type)?1:-1;
    return 0;
}
export function rankMatches(input, points, origin) {
    const {name,target,city,district,raw}=splitPlace(input,origin);
    const memory=cityOf(origin);
    const candidates=points.filter(valid).map(p=>{
        const full=norm(p.name)===norm(raw);
        const stationName=trainEnd.test(name) && isStation(p) && norm(p.name)===norm(name.slice(0,-1));
        const equal=full || stationName || norm(p.name)===norm(name) || norm(p.name)===norm(target) ||
            (isCity(p) && norm(cleanCity(p.name))===norm(target));
        const type=typeScore(name,p);
        const regionOK=(!city||cityIn(p,city)||full) && (!district||cityIn(p,district)||full);
        const exact=equal && regionOK && type>=0;
        const local=!!memory && cityIn(p,memory);
        const away=valid(origin)?relative(origin,p).distance:Infinity;
        const score=(exact?100:0)+(regionOK?16:0)+(equal?8:0)+type+(local?2:0)+(full?1:0);
        return {...p,exact,away,score};
    }).sort((a,b)=>b.score-a.score||a.away-b.away);
    // Collapse duplicate records of the same kind, retaining distinct entrances and distant namesakes.
    const unique=candidates.filter((p,i)=>!candidates.slice(0,i).some(q=>norm(p.name)===norm(q.name)
        &&(p.type===q.type || (isStation(p)&&isStation(q)))&&relative(p,q).distance<100));
    const first=unique[0];
    const ambiguous=first && unique.some(p=>p.exact && relative(first,p).distance>300);
    const tooFar=first && valid(origin) && first.away>80000;
    const auto=first?.exact && !ambiguous && !tooFar && name.length>=2 &&
        (!/^(village|hamlet|locality|isolated_dwelling)$/.test(first.type)||name.endsWith('村'));
    return {candidates:unique,auto:auto?{...first,name:label(input)}:null};
}
