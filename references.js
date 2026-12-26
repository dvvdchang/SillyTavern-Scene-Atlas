import { label, relative, valid } from './geo.js';
import { isStation } from './places.js';

// Deliberately require a demonstrative or a classifier. "第二人民医院" is a name.
const types = [
    [/^(?:车站|火车站|高铁站|地铁站|汽车站|站)$/, p=>isStation(p)||/[站駅]$/.test(p.name)],
    [/^(?:码头|渡口)$/, p=>p.type==='ferry_terminal'||p.kind==='渡口'||/码头|渡口/.test(p.name)],
    [/^(?:遗迹|遗址|废墟)$/, p=>p.kind==='遗迹'||/遗址|遗迹|废墟/.test(p.name)],
    [/^(?:港|港口|海港)$/, p=>p.kind==='港口'||/港口?$/.test(p.name)],
    [/^(?:灯塔|塔)$/, p=>/塔$/.test(p.name)],
    [/^(?:小镇|城镇|镇子|村庄|城市|城)$/, p=>p.kind==='城镇'||/[村镇城]$/.test(p.name)],
    [/^(?:驿站|驿馆)$/, p=>/驿|驿站|驿馆/.test(p.name)],
    [/^(?:面馆|面店|拉面馆)$/, p=>/面馆|面店|面庄|拉面/.test(p.name)],
    [/^(?:咖啡店|咖啡厅|咖啡馆)$/, p=>/咖啡|cafe|coffee/i.test(p.name+' '+p.type)],
    [/^(?:餐厅|饭店|餐馆|小吃店)$/, p=>p.kind==='餐饮'&&!/^(?:cafe|bar|pub|tea|coffee)$/.test(p.type)],
    [/^(?:药店|药房)$/, p=>/药店|药房|药局|pharmacy/i.test(p.name+' '+p.type)],
    [/^(?:医院|诊所)$/, p=>/医院|诊所|hospital|clinic/i.test(p.name+' '+p.type)],
    [/^(?:旅馆|酒店|宾馆|民宿|旅店|客栈)$/, p=>p.kind==='住宿'||/酒店|旅馆|宾馆|民宿|客栈/.test(p.name)],
    [/^(?:书店|书屋)$/, p=>p.type==='books'||/书店|书屋/.test(p.name)],
    [/^(?:超市|便利店)$/, p=>/超市|便利店|supermarket|convenience/i.test(p.name+' '+p.type)],
    [/^(?:店|店铺)$/, p=>['商店','餐饮','住宿'].includes(p.kind)||/店|铺|馆/.test(p.name)],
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
    const text=String(message.mes||'').replace(/<(think|thinking|details|script|style|UpdateVariable|SceneLocation)\b[^>]*>[\s\S]*?(?:<\/\1>|$)/gi,' ')
        .slice(-32000).replace(/<[^>]*>/g,' ').normalize('NFKC').toLowerCase();
    const named=part=>choices.map(p=>({p,at:part.indexOf(label(p.name).toLowerCase())}))
        .filter(item=>item.at>=0).sort((a,b)=>a.at-b.at).map(item=>item.p);
    const listed=named(text);
    if (!ordinal) return {listed};
    // Do not renumber a list after filtering unknown businesses. A missing
    // number, or conflicting suggestions for it, needs confirmation.
    const markers=[...text.matchAll(/第([一二三四五六七八九十]{1,2}|\d{1,2})(?:家|个|座|处|间|所|条)|(?:^|\n)\s*(\d{1,2})[.、)](?!\d)/g)];
    if (!markers.length) {
        // A narrator may list the map in distance order before a character
        // recommends the very same choices in a different order.
        const quotes=[...text.matchAll(/[“「『"]([^”」』"\n]{2,900})[”」』"]/g)];
        for (const quote of quotes.slice(-16).reverse()) {
            const spoken=named(quote[1]);
            if (new Set(spoken.map(p=>p.name)).size>=Math.max(ordinal,2)) return {listed:spoken};
        }
        return {listed};
    }
    const indexed=[];
    markers.forEach((mark,i)=>{
        if (number(mark[1]||mark[2])!==ordinal) return;
        const section=text.slice(mark.index+mark[0].length,markers[i+1]?.index);
        const match=named(section.split(/[。！？;\n]/)[0])[0];
        if (match) indexed.push(match);
    });
    return {listed,indexed};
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
