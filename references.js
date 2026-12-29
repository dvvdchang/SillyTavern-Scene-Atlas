import { focusFor, label, relative, valid } from './geo.js';
import {isBridge,isFerry,playerLine} from './intent.js';
import { isStation } from './places.js';

// Deliberately require a demonstrative or a classifier. "第二人民医院" is a name.
const types = [
    [/^(?:车站|火车站|高铁站|地铁站|汽车站|站)$/, p=>isStation(p)||/[站駅]$/.test(p.name)],
    [/^(?:桥|桥梁|大桥)$/,isBridge],
    [/^(?:码头|渡口|渡头)$/,isFerry],
    [/^(?:遗迹|遗址|废墟)$/, p=>p.kind==='遗迹'||/遗址|遗迹|废墟/.test(p.name)],
    [/^(?:港|港口|海港)$/, p=>p.kind==='港口'||/港口?$/.test(p.name)],
    [/^(?:灯塔|塔)$/, p=>/塔$/.test(p.name)],
    [/^(?:小镇|城镇|镇子|村庄|城市|城)$/, p=>p.kind==='城镇'||/[村镇城]$/.test(p.name)],
    [/^(?:驿站|驿馆)$/, p=>/驿|驿站|驿馆/.test(p.name)],
    [/^(?:面馆|面店|拉面馆)$/, p=>/面馆|面店|面庄|拉面/.test(p.name)],
    [/^(?:咖啡店|咖啡厅|咖啡馆)$/, p=>/咖啡|cafe|coffee/i.test(p.name+' '+p.type)],
    [/^(?:茶楼|茶馆|茶室|茶舍)$/, p=>/茶楼|茶馆|茶室|茶舍/.test(p.name)],
    [/^(?:餐厅|饭店|餐馆|小吃店)$/, p=>p.kind==='餐饮'&&!/^(?:cafe|bar|pub|tea|coffee)$/.test(p.type)],
    [/^(?:药店|药房)$/, p=>/药店|药房|药局|pharmacy/i.test(p.name+' '+p.type)],
    [/^(?:医院|诊所)$/, p=>/医院|诊所|hospital|clinic/i.test(p.name+' '+p.type)],
    [/^(?:旅馆|酒店|宾馆|民宿|旅店|客栈)$/, p=>p.kind==='住宿'||/酒店|旅馆|宾馆|民宿|客栈/.test(p.name)],
    [/^(?:书店|书屋)$/, p=>p.type==='books'||/书店|书屋/.test(p.name)],
    [/^(?:超市|便利店)$/, p=>/超市|便利店|supermarket|convenience/i.test(p.name+' '+p.type)],
    [/^(?:店|店铺)$/, p=>['商店','餐饮','住宿'].includes(p.kind)||/店|铺|馆|药房|茶楼|书屋|客栈/.test(p.name)],
    [/^(?:地方|地点|位置|推荐|选项)?$/, ()=>true],
];
const number = s => Number(s)||['','一','二','三','四','五','六','七','八','九','十','十一','十二'].indexOf(s);
export function referenceSpec(input) {
    const text = label(input).replace(/\s/g,'');
    const ordinal=text.match(/^(?:附近的|刚才的|(?:刚才)?(?:你)?推荐的)?第([一二三四五六七八九十]{1,2}|\d{1,2})(家|个|座|处|间|所|条)(.*)$/);
    const recent=text.match(/^(刚才去过|刚才经过|刚才住|刚才说|刚才提到|刚才推荐|刚才|之前|先前|上一个|上一家|刚刚|昨晚住|上次住|住过|刚去过|刚离开)?的?(那家|那个|那座|那间|那处|那所|那片|这家|这个|这座|这间|这片|这处)?(.*)$/);
    if (!ordinal && !recent?.[1] && !recent?.[2]) return null;
    const noun=ordinal?.[3]??recent[3];
    const filter=types.find(([re])=>re.test(noun))?.[1];
    const history=!!recent?.[1] && !/说|推荐|提到|经过/.test(recent[1]);
    return {filter, ordinal:ordinal?number(ordinal[1]):0, history, previous:/^上一/.test(text)};
}

function mentioned(choices, message, ordinal) {
    if (!message || message.is_system || message.is_user) return {listed:[]};
    // Characters often give recommendations inside quotes. Ignore hidden blocks
    // without stripping their spoken dialogue or storing a second copy of it.
    const text=String(message.mes||'').replace(/<!--[\s\S]*?(?:-->|$)/g,' ')
        .replace(/^ *(\x60{3,}|~{3,})[^\n]*\n[\s\S]*?(?:\n *\1[^\n]*|(?![\s\S]))/gm,' ')
        .replace(/<(think|thinking|reasoning|analysis|details|script|style|UpdateVariable|JSONPatch|SceneLocation|SceneAtlas|StatusBlock|pre|code)\b[^>]*>[\s\S]*?(?:<\/\1>|$)/gi,' ')
        .slice(-32000).replace(/<[^>]*>/g,' ').normalize('NFKC').toLowerCase();
    const named=part=>choices.map(p=>({p,at:part.indexOf(label(p.name).toLowerCase())}))
        .filter(item=>item.at>=0).sort((a,b)=>a.at-b.at).map(item=>item.p);
    const listed=named(text);
    if (!ordinal) return {listed};
    // Do not renumber a list after filtering unknown businesses. A missing
    // number, or conflicting suggestions for it, needs confirmation.
    const markers=[...text.matchAll(/第([一二三四五六七八九十]{1,2}|\d{1,2})(?:家|个|座|处|间|所|条)|(?:^|\n)\s*(\d{1,2})[.、)](?!\d)/g)];
    if (!markers.length) {
        // Keep explicit list slots even for unrecognised fictional names.
        // A,B,C may be only two map records, but B is still the second slot.
        const enumerated=part=>{
            const sections=part.split(/[。!?,;:\n]/u);
            for(const section of sections.reverse()){
                if(!section.includes('、'))continue;
                const slots=section.split('、').map(named);
                if(!slots.some(s=>s.length))continue;
                const matches=slots[ordinal-1]||[];
                return new Set(matches.map(p=>p.name)).size===1?matches:[];
            }
        };
        // A narrator may list the map in distance order before a character
        // recommends the very same choices in a different order.
        const quotes=[...text.matchAll(/[“「『"]([^”」』"\n]{2,900})[”」』"]/g)];
        for (const quote of quotes.slice(-16).reverse()) {
            const indexed=enumerated(quote[1]);
            if(indexed)return {listed,indexed};
            const spoken=named(quote[1]);
            if (new Set(spoken.map(p=>p.name)).size>=Math.max(ordinal,2)) return {listed:spoken};
        }
        return {listed,indexed:enumerated(text)};
    }
    const indexed=[];
    markers.forEach((mark,i)=>{
        if (number(mark[1]||mark[2])!==ordinal) return;
        const section=text.slice(mark.index+mark[0].length,markers[i+1]?.index);
        // A landmark used to describe the way to an unnamed choice is
        // not that choice. Stop at the first clause, not after a whole list.
        const clause=section.replace(/^\s*[,、:]\s*/,'').split(/[。!?,;\n]/)[0];
        const matches=named(clause);
        const match=matches[0];
        if(!match||new Set(matches.map(p=>p.name)).size!==1||/要么|可能|大概|也许|还是|或/.test(clause))return;
        const n=label(match.name).toLowerCase(),at=clause.indexOf(n);
        const prefix=clause.slice(0,at),suffix=clause.slice(at+n.length);
        if(/(?:路过|经过|途经|绕过|走过|不是|不叫|没说|忘了|不知道|不知名|无名|对面|离开|越过|穿过)/.test(prefix)||
            /^(?:的)?(?:附近|旁边|隔壁|斜?对面|后面|背后|以[东西南北]|边上)/.test(suffix))return;
        indexed.push(match);
    });
    return {listed,indexed};
}

// Resolve a proposed destination separately from an arrival. Reuse only
// a unique name or an unambiguous reference in the actual spoken order.
export function proposedChoice(story,point,places,reply,radius,localMap=false){
    const line=playerLine(story);
    if(!reply||!places.length||!line||/不去|不要|别去|不想|不打算|不考虑|取消|明天|改天|假如|如果|刚才去过|以后再/.test(line))return;
    const named=focusFor(story,places,true);
    if(named&&places.filter(q=>q.name===named.name).length===1)return named;
    // Ignore a companion's errand. Restrict the noun to the existing
    // classifier table; never treat arbitrary text after "第二家" as a name.
    const tokens=[...line.matchAll(/第[一二三四五六七八九十\d]{1,2}[家个座处间所条]|(?:刚才(?:推荐|提到|说)的)?那[家个座间处所]/gu)];
    if(tokens.length!==1)return;
    const token=tokens[0],before=line.slice(0,token.index).split(/[。,.!?;:“”\n]/u).at(-1);
    if(/(?:他|她|同伴|朋友|旅伴|别人|队友|他们|她们)/.test(before)&&!/(?:和|跟|陪|与)(?:他|她|同伴|朋友|旅伴|队友)一起/.test(before))return;
    const rest=line.slice(token.index+token[0].length).split(/[。,.!?;:“”\n\s]/u)[0]||'';
    const noun=rest.split(/吧|呢|在哪|怎么|多远|距离|离这|好不好|行吗|可以吗|的方向|的路|买药|取药|吃饭|喝咖啡|坐坐|看看/u)[0];
    const ref=token[0]+noun;
    if(!referenceSpec(ref)?.filter)return;
    return resolveLocal(ref,{point,places},[],reply,radius,localMap?places:null)?.point;
}

// A null result permits ordinary map lookup. Even with no match, a recognized
// reference stays local. Never send "第二家面馆" as a query or invent a location.
export function resolveLocal(input,last,history,reply,radius,worldPlaces=null) {
    const spec=referenceSpec(input);
    if (!spec && !last?.point) return null;
    const nearby=worldPlaces??(Array.isArray(last?.places)?last.places:[]).filter(p=>
        valid(p) && label(p.name) && relative(last.point,p).distance<=radius);
    if (!spec) {
        const choices=nearby.filter(p=>label(p.name)===input);
        return choices.length ? {point:choices.length===1?choices[0]:null,choices} : null;
    }
    if (!spec.filter) return {choices:[]};
    if (spec.history) {
        const visited=history.filter(spec.filter).filter(p=>!spec.previous || !last?.point || (worldPlaces?p.id!==last.point.id:relative(p,last.point).distance>3));
        const point=visited[0];
        const origin=last?.point || history[0];
        return {point:point && (worldPlaces || !origin || relative(point,origin).distance<=80000)?point:null,choices:visited};
    }
    const choices=nearby.filter(spec.filter);
    const {listed,indexed}=mentioned(choices,reply,spec.ordinal);
    const unique=[...new Map((indexed??listed).map(p=>[p.name,p])).values()];
    const item=spec.ordinal && !indexed ? unique[spec.ordinal-1] : unique.length===1?unique[0]:null;
    const point=item && choices.filter(p=>p.name===item.name).length===1 ? item : null;
    return {point,choices:[...listed,...choices.filter(p=>!listed.includes(p))]};
}
