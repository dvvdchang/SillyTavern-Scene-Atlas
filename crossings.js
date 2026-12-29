// Travel constraints only affect crossing queries. Keep the base map,
// permanent pins, observations and player position independent.
import {isBridge,isFerry,playerLine,siteKey} from './intent.js';
import {label,relative} from './geo.js';
import {accessNote,mapOffset,revealedPoint} from './world.js';
import {samePoint} from './journey.js';

const transport=new Set(['通行','中断','受限']);
const closed=new Set(['中断','封闭','禁止通行','停航']);
const uncertain=/听说|据说|听闻|传闻|传言|传说|据传|听人说|有人说|如果|假如|要是|可能|或许|据称|好像|似乎|据闻|听人讲|消息称|假设|梦里|假消息|谣言|误传|[?？]/;
const ambiguous=/尚未|并未|并没|没有|未曾|并非|不再|不属实|辟谣|昨天|昨日|以前|曾经|去年|当年|上周|一度|后来|明天|计划|准备|即将|预计|下周|夜间|白天|早晚|夜里|雨季|只在|仅在|期间|除非|除.{0,8}外|例外/;
const condition=/^(?:今天|今日|暂时|临时|目前|现已|现在|已经|全线|仍然|仍|也|暂|已|正|被|因洪水|被洪水){0,4}(禁止通行|禁止过桥|禁止上桥|禁止车辆通行|车辆禁行|仅步行|仅限步行|仅供行人通行|停航|停运|停渡|暂停运营|暂停通航|封闭|关闭|封锁|不通|无法通行|不能通行|中断|冲断|断裂|坍塌|冲毁|炸毁|通行|恢复通行|恢复通航|复航|解封|开放|修好|修复|可以通行|通车)(?:了)?(?:[,，。！!；;]|$)/;
const absolute=/^(?:东|南|西|北|东北|东南|西北|西南)(?:侧|面|边)(?:的)?/;
const change=/恢复|重开|通车|复航|解封|修好|修复|解除|开放|放行|仍可|照常|但|仅供|允许|可以|可走|可过|可通行|放开|可通车|能走|能过|可步行|例外/;

// Recognise only direct, present-tense statements about one facility.
// A qualified or conflicting note stays in the original description.
function authored(world,visible,sites){
    const byName=new Map(),facts=new Map();
    for(const p of world.places){
        for(const n of [p.name,...p.aliases]){
            if(byName.has(n)&&byName.get(n)!==p.id)byName.set(n,null);
            else byName.set(n,p.id);
        }
    }
    const candidates=new Set(sites.map(p=>p.id));
    function subject(line){
        // Names are at most 30 characters. Bound the lookup by the line,
        // not by all 500 places and their aliases on every redraw.
        for(let i=Math.min(line.length,30);i>0;i--){
            const name=line.slice(0,i);
            if(byName.has(name))return name;
        }
    }
    function record(id,value){
        if(facts.has(id)&&facts.get(id)!==value)value='';
        facts.set(id,value);
    }
    for(const from of visible){
        if(!from.note)continue;
        const raw=accessNote(revealedPoint(world,from,visible)).replace(/^\n通行注记：/,'');
        if(!raw)continue;
        const lines=raw.split(/(?<=[。！？!?])/u);
        for(const [i,line] of lines.entries()){
            // Split only when a new named subject begins. "行人可以走"
            // still qualifies the preceding bridge, even after a comma.
            if(uncertain.test(line))continue;
            const statements=[];
            for(const part of line.split(/[,，;；]/u)){
                const clause=part.trim();
                const sentence=subject(clause)?clause:clause.replace(absolute,'');
                const name=subject(sentence);
                if(name)statements.push({id:byName.get(name),rest:sentence.slice(name.length),tail:''});
                else if(statements.length)statements.at(-1).tail+=sentence;
                else if(condition.test(sentence))statements.push({id:from.id,rest:sentence,tail:''});
            }
            for(const {id,rest,tail} of statements){
                if(!candidates.has(id))continue;
                const match=condition.exec(rest);
                if(!match)continue;
                const after=lines[i+1]||'';
                if(ambiguous.test(line)||change.test(tail)||change.test(after)&&!subject(after.replace(absolute,''))){
                    record(id,'');continue;
                }
                const status=match[1];
                record(id,/通车|复航|^(?:可以)?通行$|恢复|开放|解封|修好|修复/.test(status)?'':
                    /车辆/.test(status)?'车辆禁行':/步行|行人/.test(status)?'仅步行':
                    /停航|停渡|暂停通航/.test(status)?'停航':status==='禁止通行'?status:'封闭');
            }
        }
    }
    return facts;
}

export function withCrossings(plan,places,{world,visible,settings,story,pins=[],reports=[]}){
    if(!plan.goals.includes('过河')||!settings.adapt||!settings.sendEnvironment||!settings.sendTransport||
        !world&&!settings.infoRoads)return plan;
    const sites=places.filter(p=>isFerry(p)||isBridge(p));
    if(!sites.length)return plan;
    const notes=world?authored(world,visible,sites):null;
    const shared=pins.filter(p=>p.shared&&p.access);
    const confirmed=reports.filter(r=>r.source==='亲见'&&!r.pending&&!r.ignored&&r.mapped&&!r.ambiguous&&transport.has(r.status));
    const text=playerLine(story);
    const driving=/(?:开车|驾车|自驾|开着车|开着.{0,5}车|驾着.{0,5}车|骑摩托)/.test(text)&&
        !/不开车|不驾车|不自驾|放弃开车|下车|停车|步行|走路|徒步|弃车/.test(text);
    const closures=new Map();
    for(const site of sites){
        const pin=shared.find(t=>samePoint(t.point,site,world));
        const report=(world||settings.infoWater)&&confirmed.find(r=>r.name===site.name);
        const status=pin?.access||report?.status||notes?.get(site.id);
        if(!closed.has(status)&&!(driving&&['仅步行','车辆禁行'].includes(status)))continue;
        closures.set(siteKey(site),{site,status,pin:pin?.id,alias:pin?.name,fromNote:!pin&&!report});
    }
    return closures.size?{...plan,closures}:plan;
}

// Scope is applied after deciding how far to search. A distant sealed
// crossing must not leak into the prompt just because it is visible on a map.
export function localClosures(plan,places,point,world,story){
    if(!plan.closures)return [];
    const list=[];
    for(const p of places){
        const r=plan.closures.get(siteKey(p));
        if(!r)continue;
        const d=world?mapOffset(world,point,p).ratio:relative(point,p).distance;
        if(d>0)list.push({...r,d});
    }
    const asked=playerLine(story);
    const rank=r=>asked.includes(r.site.name)||r.alias&&asked.includes(r.alias)?1:0;
    const seen=new Set();
    return list.sort((a,b)=>rank(b)-rank(a)||a.d-b.d)
        .filter(r=>!seen.has(r.site.name)&&seen.add(r.site.name)).slice(0,3);
}

export function crossingLines(rows,point,limit){
    let text='';
    const included=[];
    const existing=accessNote(point);
    for(const row of rows){
        const name=label(row.site.name,30);
        if(row.fromNote&&existing.includes(name))continue;
        const alias=row.alias&&row.alias!==name?label(row.alias,30):'';
        const withName=alias?alias+'（图名'+name+'）':name;
        for(const n of new Set([withName,name])){
            const next=text+(text?'、':'\n【通行】')+n+'（'+row.status+'）';
            if(next.length>limit)continue;
            text=next;included.push(row);break;
        }
    }
    return {text,included};
}
