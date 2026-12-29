import { blockedFor, followup, orderedFor, planFor, playerLine } from './intent.js';

export const MAX_LAT = 85.0511287;
export const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
export const valid = p => !!p && Number.isFinite(p.lat) && Math.abs(p.lat) <= MAX_LAT
    && Number.isFinite(p.lon) && Math.abs(p.lon) <= 180;

// Map labels are data. Never interpolate them into HTML, ST macros or template syntax.
export function label(value, limit = 48) {
    return typeof value === 'string' ? value.normalize('NFKC')
        .replace(/[\p{C}<>{}\[\]$`|\\]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, limit) : '';
}

export function coordinates(input) {
    const m = input.trim().match(/^(-?\d+(?:\.\d+)?)\s*[,，]\s*(-?\d+(?:\.\d+)?)$/);
    if (!m) return null;
    const p = { lat: Number(m[1]), lon: Number(m[2]) };
    return valid(p) ? p : null;
}

const rad = Math.PI / 180;
export function relative(a, b, withBearing=false) {
    const lat = a.lat * rad, other = b.lat * rad, dl = (b.lon - a.lon) * rad;
    const h = Math.sin((lat - other) / 2) ** 2 + Math.cos(lat) * Math.cos(other) * Math.sin(dl / 2) ** 2;
    const distance = Math.round(12742000 * Math.asin(Math.min(1, Math.sqrt(h))));
    const angle = Math.atan2(Math.sin(dl) * Math.cos(other),
        Math.cos(lat) * Math.sin(other) - Math.sin(lat) * Math.cos(other) * Math.cos(dl));
    return { distance, ...(withBearing?{bearing:(angle/rad+360)%360}:{}), direction: ['北','东北','东','东南','南','西南','西','西北'][(Math.round(angle / rad / 45) + 8) % 8] };
}

export const meters = n => n < 1000 ? n + '米' : +(n / 1000).toFixed(1) + '公里';
export const pointName = p => p.lat.toFixed(4) + ', ' + p.lon.toFixed(4);

function category(key, type) {
    if (/^(hospital|pharmacy|clinic|doctors|dentist|healthcare)$/.test(type)) return '医疗';
    if (/^(railway|public_transport|aeroway)$/.test(key) || /^(station|bus_stop|bus_station|bridge|pier|ferry|ferry_terminal|subway_entrance|train_station|taxi)$/.test(type)) return '交通';
    if (/^(cafe|bar|pub|fast_food|food_court|restaurant|ice_cream|bakery|tea|coffee)$/.test(type)) return '餐饮';
    if (/^(natural|waterway|landuse)$/.test(key) || /^(park|garden|peak|wood|beach|nature_reserve)$/.test(type)) return '自然';
    if (/^(hotel|motel|guest_house|hostel|apartment)$/.test(type)) return '住宿';
    if (key === 'shop' || type === 'marketplace') return '商店';
    if (/^(tourism|historic|leisure|place)$/.test(key) || /^(museum|theatre|cinema|library|university)$/.test(type)) return '地标';
    return '公共';
}

export function featurePoint(f) {
    const q = f?.properties, [lon, lat] = f?.geometry?.coordinates ?? [];
    if (!q || !valid({ lat, lon })) return null;
    const name = label(q.name || q.street);
    if (!name) return null;
    const parts=[q.country,q.state,q.city,q.district].map(x=>label(x,20));
    const area=parts.filter((x,i)=>x && x!==name &&
        !parts.slice(0,i).some(prev=>prev.replace(/市$/,'')===x.replace(/市$/,''))).join(' · ');
    return { name, lat, lon, area, city:label(q.city,32), region:label(q.state,32),
        kind: category(q.osm_key, q.osm_value), type: label(q.osm_value, 24) };
}

const interests = [
    ['医疗', /伤口|受伤|流血|医院|急救|看病|买药|买不到药|买到药|药店|药房|药.{0,3}没买到|诊所/],
    ['餐饮', /吃饭|吃面|饿|餐馆|饭店|面馆|咖啡|喝茶|吃点|早饭|午饭|午餐|早餐|晚饭|晚餐|美食/],
    ['交通', /赶车|地铁|坐车|乘车|车站|公交|火车|打车|渡口/],
    ['住宿', /住店|过夜|旅馆|酒店|住宿|投宿|宾馆|民宿|住一晚|住的地方|地方住|落脚处/],
    ['商店', /购物|买东西|超市|便利店|商场|补给/],
    ['自然', /散步|公园|郊游|踏青|河边|海边/],
];

const preciseNeeds = [
    [/买药|买不到药|买到药|药店|药房|药.{0,3}没买到/, /药局|药店|药房|pharmacy/i],
    [/看病|医院|诊所/, /医院|诊所|hospital|clinic/i],
    [/咖啡/, /咖啡|cafe|coffee/i],
    [/面馆|吃面/, /面馆|面店|拉面|面庄/],
    [/吃饭|饿|餐馆|饭店|早饭|午饭|午餐|早餐|晚饭|晚餐/, /餐馆|餐厅|饭店|面馆|快餐|restaurant|food_court|fast_food/i],
];
// A failed search or an unmet need is not a rejection. Only explicit refusals
// exclude a category, and a more specific request in the same sentence can win.
function refused(before, word) {
    if (/(?:有没有|是否有|没(?:有)?(?:找到|订到|买到|吃过)?|找不到|订不到|买不到|没能找到|还未|尚未)(?:一家|合适的|附近的)?$/.test(before)) return false;
    if (/(?:不|没那么|不太|并不)$/.test(before) && word==='饿') return true;
    return /(?:不用|不需要|没必要|无需|不必|不想|不要|别|不打算|不再|不考虑|不愿意|不去|不找|不吃|不住|不买|不喝|不坐|拒绝|不用再)(?:去|再|找|吃|住|订|买|喝|看|坐|考虑|任何|附近的?|一家|了|什么|那家|这家|到){0,4}$/.test(before) ||
        (/(?:不|别)$/.test(before) && /^(?:吃饭|吃面|喝茶|买药|住店|过夜|看病|坐车|打车)$/.test(word));
}
export function currentNeed(story) {
    const recent = typeof story === 'string' ? [{mes:story,is_user:true}] : story;
    const players = recent.filter(m => m.is_user&&!m.is_system);
    const ignored = new Set();
    // A finished errand must not silently rank the next unrelated turn.
    // Only an explicit continuation can reuse an earlier category.
    const latest=players.length ? players : recent;
    for (const m of latest.slice(followup(playerLine(story))?-2:-1).reverse()) {
        const text = String(m.mes ?? '').slice(-500);
        const parts = text.split(/[，。；！？,;!?\n]|但是|改为|而是|还是想|只想|不过|改去/);
        const rejected = new Map(), wanted = new Map();
        for (const part of parts.reverse()) {
            const matches = interests.flatMap(([kind,re])=>Array.from(part.matchAll(new RegExp(re,'g')),hit=>({kind,hit})))
                .sort((a,b)=>b.hit.index-a.hit.index);
            for (const {kind,hit} of matches) {
                if (ignored.has(kind)) continue;
                const before = part.slice(0, hit.index);
                const specific=preciseNeeds.find(([re])=>re.test(hit[0]))?.[1];
                if (refused(before,hit[0])) {
                    if (wanted.has(kind) && (!specific || wanted.get(kind)===specific)) continue;
                    if (!rejected.has(kind)) rejected.set(kind,new Set());
                    rejected.get(kind).add(specific);
                } else if (!wanted.has(kind)) {
                    const denied=rejected.get(kind);
                    // A later change of mind wins, except for distinct subtypes
                    // such as "买药，不去医院".
                    if (!denied || (specific && !denied.has(undefined) && !denied.has(specific))) wanted.set(kind,specific);
                }
            }
        }
        const avoid=[];
        for (const [kind,denied] of rejected) {
            if (!wanted.has(kind)) ignored.add(kind);
            else for (const match of denied) if (match) avoid.push(match);
        }
        if (wanted.size) {
            const [kind,specific]=wanted.entries().next().value;
            const compare=/(?:(?<!第)[两二三四五几多2-9]家|两处|对比|比较|备选|另一个)/.test(text);
            return {kind,specific,ignored,avoid,compare};
        }
    }
    return { ignored };
}

export const coordinateKey=p=>p.lat.toFixed(6)+','+p.lon.toFixed(6);

// Prioritise a player's destination or question over place names in a
// companion's plan. This affects relevance only, never confirms an arrival.
export function focusFor(story,places,requireCue=false) {
    const user=typeof story==='string'?story:story?.findLast(m=>m.is_user&&!m.is_system)?.mes;
    const text=String(user||'').slice(-1800).normalize('NFKC').toLowerCase();
    if(!text)return;
    // Score a spelling once even if hundreds of pins share the same alias.
    // Keep all matching pins until the longest, highest priority mention wins.
    const owners=new Map();
    for(const p of places) {
        for(const raw of [p.name,...(p.aliases||[])]) {
            const name=label(raw).toLowerCase();
            if(name.length<2 || !text.includes(name))continue;
            if(!owners.has(name))owners.set(name,new Set());
            owners.get(name).add(p);
        }
    }
    const matches=[];
    for(const [name,points] of owners){
        let best;
        for(let i=text.indexOf(name);i>=0;i=text.indexOf(name,i+name.length)) {
            const before=text.slice(Math.max(0,i-65),i).split(/[,.!?:;\n。…]/).at(-1);
            const after=text.slice(i+name.length,i+name.length+25).split(/[,.!?:;\n。]/)[0];
            if (/(?:不去|不想去|别去|没去|离开|走出|而不是|不要去|回忆起|不打算去|刚从|来自|途经|路过|经由|经过|绕开|避开|不往|不去看|不去找|从|告别)$/.test(before))continue;
            if (/(?:不|没|别|未)(?:愿意|准备|打算|再|想|要|会|能|决定|用|有){0,3}(?:去|前往|赶往|到|走去|面朝|面向|返?回到?|折返)$/.test(before))continue;
            const question=/哪边|在哪|朝哪|方向|几公里|多远|距离|怎么去|怎么走|怎么到|什么方位|海拔|高差|路线/.test(before.slice(-15)+after);
            const face=/(?:面向|面朝|正对着?|朝着|望向|看向|面对)$/.test(before);
            const returning=/(?:返?回到?|折返)(?:了|那座|那家)?$/.test(before);
            const want=returning||/(?:到|去|往|找|向|赶赴|靠近|寻找|送到|直奔|抵达)(?:了|那座|那家|附近的)?$/.test(before);
            const sideStory=/(?:他|她|别人|朋友|同伴|旅伴|队友|同行者|有人|向导|听说|传说|提到|听闻|记得|回忆|曾经|上次|昨天|去年)/.test(before)
                && !/(?:我|我们|咱们|玩家)(?:自己|一起|打算|也|则|现在|要|马上|步行|决定|想|正|先|只|得|还){0,4}(?:去|前往|赶赴|到|面向|面朝|走去|出发去|返?回到?|折返)$/.test(before);
            const joint=/(?:和|跟|与|陪|同)(?:我|我们|她|他|同伴|朋友|旅伴|队友|同行者)(?:一起|结伴|步行|开车|搭船|现在|先|出发|动身){0,4}(?:去|到|前往|赶往|走去|返?回到?|折返)$/.test(before);
            if(sideStory&&!joint&&!question&&!face)continue;
            const later=/改天|明天|等会儿|下次|以后|到时候|后天|将来/.test(before);
            const actor=joint||/(?:我|咱们|玩家)/.test(before)&&!/转告|告诉|吩咐|让他|让她/.test(before);
            const primary=/(?:最后|最终|终点|改去|改道|改往|改成)/.test(before);
            const waypoint=/(?:途中|顺路|中途|半路|沿途|顺道)/.test(before);
            const faceOther=face&&!actor&&!/^(?:现在|站着|正|直接|请|请你|转身)?(?:面向|面朝|正对着?|朝着|望向|看向|面对)$/.test(before);
            const score=face&&!faceOther?8:question?7:want?(later||waypoint?1:primary?6:actor?5:4):0;
            if (requireCue && !score) continue;
            if(!best||score>=best.score)best={i,score,length:name.length};
        }
        if(best)for(const p of points)matches.push({...best,p});
    }
    matches.sort((a,b)=>b.score-a.score || b.i-a.i || b.length-a.length);
    const first=matches[0]?.p;
    if(!first)return;
    const tied=matches.filter(v=>v.i===matches[0].i && v.score===matches[0].score && v.length===matches[0].length);
    if (tied.some(v=>v.p!==first && (!valid(v.p)||!valid(first)||relative(first,v.p).distance>=50)))return;
    return first;
}

// Only place an object to the player's left/right when there is an explicit
// reference point. Use the already filtered set so fog and radius still apply.
export function requestedSides(story,focus,places) {
    if(!focus)return [];
    const mes=typeof story==='string'?story:story?.findLast(m=>m.is_user&&!m.is_system)?.mes;
    const text=String(mes??'').slice(-1800);
    const both=/左右(?:两[侧边旁]|两手|[各分都])|两[侧边旁]/.test(text);
    const sides=new Set();
    if(both){sides.add('左');sides.add('右');}
    for(const match of text.matchAll(/([左右])(?:([前后])|手|边|侧|方)/g))sides.add(match[1]+(match[2]||''));
    if(/身后|正后方|背后有什么/.test(text))sides.add('后');
    const picked=new Set();
    for(const side of sides){
        const eligible=places.filter(p=>p!==focus&&p.name!==focus.name&&sideOfGoal(focus,p).startsWith(side));
        const exact=eligible.filter(p=>sideOfGoal(focus,p)===side);
        const pool=exact.length?exact:eligible;
        const range=p=>p.ratio??p.distance;
        const nearest=pool.sort((a,b)=>range(a)-range(b))[0];
        if(nearest)picked.add(nearest);
    }
    return places.filter(p=>picked.has(p));
}

export function selectNearby(point, places, radius, count, story = '', plan=planFor(story)) {
    const { kind:need, specific, ignored, avoid=[], compare } = currentNeed(story);
    const all = places.filter(valid).map(p => ({ ...p, name: label(p.name, 34), ...relative(point,p,true) }))
        .filter(p => p.name && !ignored.has(p.kind) && !avoid.some(re=>re.test(p.name+' '+(p.type??'')))
            && p.distance <= radius && p.distance > 3 && p.name !== point.name && !/^[\d -]+$/.test(p.name))
        .sort((a, b) => a.distance - b.distance);
    const used = new Set(), categories = new Map(), chosen = [];
    const origin = point.name?.replace(/(?:火车站|车站|站|駅)$/, '');
    function take(p) {
        const key = p.name.replace(/\s/g, '').toLowerCase();
        if (used.has(key) || chosen.length >= count || (!p.requestedSide && categories.get(p.kind) >= 2)) return;
        if (p.kind === '交通' && p.distance < 100 && origin === p.name.replace(/(?:火车站|车站|站|駅)$/, '')) return;
        used.add(key);
        categories.set(p.kind, (categories.get(p.kind) || 0) + 1);
        chosen.push(p);
    }
    const explicit=plan.choice&&all.find(p=>p.name===plan.choice);
    let focus=explicit||focusFor(story,all);
    // In “the ferry is shut; where else can we cross?” a bare mention
    // describes an obstacle. A question about that very site still wins.
    if(!explicit&&focus&&blockedFor(focus,plan))focus=focusFor(story,all,true);
    if (focus) { focus.focus=true;take(focus); }
    for(const p of requestedSides(story,focus,all))take({...p,requestedSide:true});
    const guided=orderedFor(all,plan,focus);
    // Preserve subtype and diversity for simple pharmacy/coffee requests.
    if(plan.picks.length||plan.goals.length>1||!specific)
        for(const p of guided)take(p);
    const targets=compare?2:1;
    if (specific) {
        for (const p of all) {
            if ((categories.get(need)??0)>=targets) break;
            if (p.kind===need && specific.test(p.name+' '+(p.type??''))) take(p);
        }
    }
    for (const p of all) if (p.kind === need && (categories.get(need)??0)<targets) take(p);
    for (const p of all) if (!categories.has(p.kind)) take(p);
    const angles=new Set(chosen.map(p=>p.direction));
    for (const p of all) if(!angles.has(p.direction)) {
        const before=chosen.length;
        take(p);
        if(chosen.length>before)angles.add(p.direction);
    }
    for (const p of all) take(p);
    return chosen;
}

export function featureGroup(kind) {
    if (['water','watercourse','waterLabel'].includes(kind))return 'infoWater';
    if (['bridge','artery','road','rail','main','air'].includes(kind))return 'infoRoads';
    if (['peak','terrain'].includes(kind))return 'infoTerrain';
    return 'infoLand';
}

export function relationText(link,options={}) {
    if(!link)return '';
    const parts=[];
    if(link.spans&&options.infoRoads!==false&&options.infoWater!==false)parts.push('桥位跨'+label(link.spans,18));
    if(link.water && options.infoWater!==false)parts.push('直线跨'+label(link.water,18));
    if(options.infoRoads!==false) {
        if(link.rail)parts.push('直线与铁路平面相交');
        if(link.motorway)parts.push('直线与高速公路平面相交');
        if(link.bridge && options.infoWater!==false) {
            const b=link.bridge;
            parts.push('桥位'+label(b.name,19)+'在'+label(b.direction,2)+'约'+meters(b.distance)+'，开闭未知');
        }
    }
    return parts.length?parts.join('，')+'，通行须核实':'';
}

function geomText(f,compact=false) {
    if(!f.name) return label(f.text,38);
    const where=f.inside?'在':f.distance<15?'近旁':label(f.direction,2)+'约'+meters(f.distance);
    const unit=f.kind==='watercourse'?'水道线':f.kind==='waterLabel'||f.kind==='locality'?'标注点':
        f.kind==='water'&&!f.inside?'水边':'';
    const axis=!compact && f.axis?'（局部'+label(f.axis,8)+'走向）':'';
    const height=Number.isFinite(f.height)?'（峰顶海拔'+Math.round(f.height)+'米）':'';
    return where+label(f.name,22)+unit+height+axis;
}

// A facing is only a conditional frame of reference. Neither the user's
// device heading nor the route taken can be deduced from a displacement.
function compass(p) {
    if(p.direction?.length!==1||!Number.isFinite(p.bearing))return label(p.direction,2);
    return Math.abs(p.bearing-Math.round(p.bearing/90)*90)<=7.5?'近正'+p.direction:p.direction;
}
export function sideOfGoal(goal,p) {
    if(!Number.isFinite(goal?.bearing)||!Number.isFinite(p.bearing))return '';
    const index=(Math.round((p.bearing-goal.bearing)/45)+8)%8;
    return ['前','右前','右','右后','后','左后','左','左前'][index];
}

export function summary(point,places,budget=240,environment=[],options={}) {
    if(!valid(point))return '';
    const name=label(point.name,36)||pointName(point);
    const region=[point.region,point.city].filter((s,i,a)=>s&&a.indexOf(s)===i).join(' · ');
    const area=label(point.area||region,34).replaceAll(' · ','/'),detail=label(point.detail,12);
    const headers='【剧情地理背景 · 直线距离，地标未必途经】';
    const base='\n当前位置：'+name+(detail?' · '+detail+'（按车站定位）':'');
    const areas=area && area!=='坐标'?'（'+area+'）':'';
    const desc=p=>label(p.name,32)+'（'+label(p.kind,5)+'）';
    const poi=p=>'\n'+label(p.direction,2)+'约'+meters(p.distance)+' · '+desc(p);
    const opts=options.sendEnvironment===false?{...options,links:null,relief:null}:options;
    const facts=opts.sendEnvironment===false?[]:environment.filter(f=>opts[featureGroup(f.kind)]!==false);
    const getLink=p=>valid(p)?opts.links?.[coordinateKey(p)]:null;
    const focus=places.find(p=>p.focus);
    const pick=focus||places[0];
    const selected=[];
    const peak=focus && facts.find(f=>f.kind==='peak' && f.name===focus.name && Number.isFinite(f.height)
        && Math.abs(f.distance-focus.distance)<80 && (f.direction===focus.direction || f.distance<30));
    const extra=p=>relationText(getLink(p),opts);
    const repeats=places.reduce((count,p)=>{
        const note=extra(p);
        if(note)count.set(note,(count.get(note)||0)+1);
        return count;
    },new Map());
    const describeLink=text=>repeats.get(text)>1?'多处地点的'+text:text;
    const emitted=new Set();
    const terrain=opts.infoTerrain!==false?opts.relief:null;
    const height=p=>{
        if(!terrain)return '';
        const delta=getLink(p)?.rise;
        return Number.isFinite(delta)&&Math.abs(delta)>=25?'，地表比此处'+(delta>0?'高':'低')+'约'+Math.abs(delta)+'米':'';
    };
    let main='',relation='';
    if(pick) {
        const lead=focus?'\n从此处看，'+label(pick.name,30)+'在'+compass(pick)+'约'+meters(pick.distance)+'，起步路线未定':poi(pick);
        main=lead;
        relation=extra(pick);
    }
    // At the smallest setting protect the point, its direction and the water
    // crossing before adding district context or decorative features.
    let crossing=relation?'\n'+describeLink(relation):'';
    let result=headers+base;
    if (result.length+main.length+crossing.length>budget)result='【地图 · 直线】'+base;
    if(pick && result.length+main.length+crossing.length>budget){
        const water=opts.infoWater!==false && (getLink(pick)?.water||opts.infoRoads!==false&&getLink(pick)?.spans);
        const short=water?'\n直线跨'+label(water,18)+'，通行须核实':'\n直线可能有阻隔，通行须核实';
        if(relation)crossing=short;
        if(result.length+main.length+crossing.length>budget){
            main='\n'+(focus?'目标：':'')+label(pick.name,32)+'，'+compass(pick)+'约'+meters(pick.distance);
        }
        if(result.length+main.length+crossing.length>budget){
            result='【地图 · 直线】\n当前位置：'+name+(detail?'（按车站定位）':'');
            if(relation && result.length+main.length+crossing.length>budget)
                crossing=water?'\n直线跨水，通行须核实':'\n通行须核实';
        }
    }
    const append=line=>{if(!line||result.length+line.length>budget)return false;result+=line;return true;};
    if(result.length+areas.length+main.length+crossing.length<=budget)append(areas);
    if (pick) {
        const top=peak?'，峰顶标高'+peak.height+'米':'';
        const delta=height(pick);
        const extraRoom=budget-result.length-main.length-crossing.length;
        const vertical=[top+delta,top,delta].find(s=>s&&s.length<=extraRoom);
        append(main+(vertical||''));
        if(crossing) {
            if(append(crossing))emitted.add(relation);
            else append('\n直线可能有阻隔，通行须核实');
        }
    }
    if (terrain?.text && !append('\n'+(terrain.stale?'前次采样：':'')+label(terrain.text,68).replaceAll(',','，')) && Number.isFinite(terrain.center))
        append('\n'+(terrain.stale?'前次采样：':'')+'地表海拔约'+terrain.center+'米');
    const priority={watercourse:0,peak:1,waterLabel:2,water:3,area:3,land:4,artery:5,road:6,rail:6,main:7,bridge:8,park:9,locality:10,district:11};
    if(opts.plan?.goals.some(g=>g==='过河'||g==='临水'))Object.assign(priority,{watercourse:-4,water:-3,bridge:-2});
    if(opts.plan?.goals.includes('离城'))Object.assign(priority,{main:-4,artery:-3,road:-2});
    if(opts.plan?.goals.includes('登高'))Object.assign(priority,{peak:-4,land:-2});
    const sorted=facts.slice().sort((a,b)=>{
        const score=f=>f.inside?-1:priority[f.kind]??5;
        return score(a)-score(b)||(a.distance||0)-(b.distance||0);
    });
    const names=new Set();
    const requested=places.filter(p=>p.requestedSide).length;
    const reserve=places.length>1?Math.min(requested?requested*44:focus?54:38,Math.max(0,budget-result.length-38)):0;
    const room=Math.min(106,budget-result.length-reserve);
    let caution=false;
    for(const f of sorted) {
        if(!f.text || f.name&&names.has(f.name))continue;
        if (focus && f.name===focus.name)continue;
        if (f.kind==='bridge' && relation && getLink(pick)?.bridge)continue;
        const risk=!relation&&(caution||f.caution);
        const cautionText=risk?'。通行须核实':'';
        for(const compact of [false,true]){
            let fact=geomText(f,compact);
            if(relation && opts.infoWater!==false && f.kind==='watercourse' && f.name===getLink(pick)?.water){
                if(!f.axis)continue;
                fact=label(f.name,22)+'局部'+label(f.axis,8)+'走向';
            }
            if(relation && getLink(pick)?.water && f.kind==='water' && !f.inside && /^(河流|运河|溪流)$/.test(f.name))
                fact='最近水边约'+meters(f.distance);
            const line='\n地理环境：'+[...selected,fact].join('，')+cautionText;
            if(line.length>room)continue;
            selected.push(fact);names.add(f.name);caution=risk;break;
        }
        if(selected.length>=5)break;
    }
    if(selected.length)append('\n地理环境：'+selected.join('，')+(caution?'。通行须核实':''));
    let oriented=false;
    for(const p of places) {
        if(p===pick || (relation && opts.infoRoads!==false && getLink(pick)?.bridge?.name===p.name))continue;
        const raw=extra(p), note=emitted.has(raw)?'':describeLink(raw);
        const line=poi(p);
        const side=focus && sideOfGoal(focus,p);
        if(side && (!oriented||p.requestedSide) && !note) {
            if(append('\n面向目标时，'+side+'方'+label(p.name,30)+'（'+label(p.direction,2)+'约'+meters(p.distance)+'，仅作参照）')){
                oriented=true;
                continue;
            }
        }
        if(append(line+height(p)+(note?'，'+note:''))) {if(note)emitted.add(raw);}
        else if(!note)append(line);
    }
    return result;
}
