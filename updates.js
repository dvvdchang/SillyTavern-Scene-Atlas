import {label} from './geo.js';
import {readSceneRecord} from './scene-tag.js';
import {immediateIntent} from './locate.js';

// Single assistant response, a separate namespace from the card's MVU
// commands. The extension never evaluates script or accepts patch paths.
export const UPDATE_RULE='【行迹·地理更新】正常写完整剧情及原有卡片内容后，末行仅追加一次 <SceneAtlas>{"位置":"原地","依据":"","变化":[]}</SceneAtlas>。位置只填玩家最终实际到达的一个地名，或原地、途中、未知。到达须逐字摘录正文中玩家在场的短句作依据，含玩家姓名或人称。排除计划、路过、回忆和他人行动。变化只列本轮新增或改变的地理事实，最多3条，没变化用[]。抵达已知地点无须报发现。每条为{"地点":"具体地名","状态":"中断","来源":"亲见","依据":"含该地名的正文原句"}。状态限发现、通行、受限、中断、危险、解除危险。来源限亲见、传闻。依据须逐字摘录，限48字。不要坐标，不重复地图资料，不改卡片变量格式。';

const types=new Map([['发现','发现'],['通行','通行'],['受限','通行'],['中断','通行'],['危险','风险'],['解除危险','风险']]);
export const reportTypes=[...types.keys()];
const normalize=s=>s.normalize('NFKC').replace(/\s+/gu,'').toLowerCase();
const allowed=(value,fields)=>!!value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).every(k=>fields.includes(k));
const placeName=s=>typeof s==='string'&&/^[\p{L}\p{N}·. ー'’-]{1,30}$/u.test(s.trim())&&/\p{L}/u.test(s)&&
    !/^(?:具体地名|地点|地名|当前位置|目的地|某地|null|undefined|constructor|prototype)$/i.test(s.trim())?label(s,30):'';
const reportSource=/据说|传闻|听(?:说|闻|人说)|据传|听人讲|有人说|传言|听来的|据称|谣传|声称|传来消息|听她说|听他说/;
const uncertain=/要是|假如|假设|如果|明天|计划|打算|想象|梦见|梦中|回忆|还没到|尚未抵达|并未到达/;
const evidence=(text,s)=>{
    if(typeof s!=='string'||s.trim().length<2||s.trim().length>48||/[<>{}\[\]$\x60\p{C}]/u.test(s.normalize('NFKC')))return '';
    const plain=s.trim();
    if(text.includes(normalize(plain)))return plain;
    // Accept a final punctuation substitution only at a real boundary.
    // The evidence saved/displayed is the exact matching substring.
    const core=plain.replace(/[。.!！]$/u,'');
    if(core===plain||core.length<2)return '';
    const part=normalize(core),start=text.lastIndexOf(part);
    return start>=0&&/[，,。.!！;；”」』]/.test(text[start+part.length]||'')?core:'';
};
function contextBefore(text,quote){
    const at=text.lastIndexOf(normalize(quote));
    return text.slice(Math.max(0,at-28),at).split(/[。!?;]/).at(-1);
}
// Fail closed on explicit opposites. This is a veto, not a route inference.
function contradicts(status,quote){
    if(status==='通行')return /禁止通行|无法通行|不可通行|不能通行|尚未恢复|仍然?停航|已经停航|桥面(?:已|已经)?坍塌/.test(quote);
    if(status==='中断')return /正常通行|已(?:经)?恢复通行|仍(?:然)?可通行|从未中断|没有封闭|并未中断|重新通车/.test(quote);
    return false;
}
// Require evidence for the *reported property*. A nearby blast, a
// proposed closure or a character walking over a bridge proves none.
const closed=/禁止(?:一切)?通行|禁止入内|禁止过桥|不(?:许|准)通行|无法通行|不能(?:再)?(?:通行|通过|过)|无法(?:通过|过)|不通|断了|已断|掀翻|被冲垮|冲断|冲毁|卷走|冲走|炸断|炸毁|断裂|已毁|摧毁|全毁|彻底损毁|夷为平地|垮塌|塌了|坍塌|中断|停航|停渡|停运|封锁|封掉|封路|封桥|封闭|封死|封了|关闭|停用|不再通车|不让(?:任何人|人)?过/;
const reopened=/放行|解封|解除(?:封锁|禁令|限制)|撤(?:了|去|掉|销|除|走|下).{0,4}(?:路障|关卡|封条|禁令|围栏|岗哨)|开放|不再.{0,4}拦|恢复(?:了)?(?:通行|通车|通航|运行|渡运)|通车|复航|重新开|已疏通|可(?:以)?(?:正常|自由|顺利|安全)?(?:通行|通过|过桥)|正常通行|允许.{0,5}过/;
const limited=/受限|限行|封了[东西南北]门|[东西南北]门封闭|限制|管制|限时|限载|凭.{0,6}(?:放行|通行)|只(?:能|许|放|允|放行|开|让|限|剩|通)|仅(?:能|限|准|许|允|放|供|容|剩|通)|禁止车辆|不许车辆|半边|一侧.{0,4}(?:塌|封)|部分(?:损|毁|坍|中断|封闭)|禁止.{1,4}通行/;
const tentative=/并(?:没|未)|从未|尚未|还没|未曾|并非|没(?:有)?(?:被|遭|真)?(?:炸|封|塌|断|垮|恢复|关闭|停航)|未(?:被|遭|真的)?(?:炸|封|塌|断|垮|恢复|关闭|停航)|完好无损|毫发无伤|(?:似乎|大概|计划|可能|准备|好像|据猜测|或许|听错|将要|将被|将于|打算|要不要|能不能|是不是|梦里|梦到|假消息|谣言|误传|不属实|说法有误|辟谣|只是演习|并不是真的|本想|当年|去年|曾经|昨天|一度)/;
function supports(status,quote,text,name,heard){
    if(status==='发现')return true;
    const literal=normalize(quote),site=normalize(name);
    const at=text.lastIndexOf(literal);
    const before=contextBefore(text,quote);
    const after=/[。.!;！]$/.test(literal)?'':text.slice(at+literal.length,at+literal.length+44).split(/[。!;！\n]/)[0];
    const sentence=heard?literal:before+literal+after;
    if(tentative.test(sentence)||/[?？]|(?:吗|么)[”」』"]?$/.test(sentence))return false;
    if(/(?:是假|是假的|是谣言|并不|不是真的|为谣言|的谣言|纯属虚构|完全错误)/.test(after))return false;
    const target=literal.includes(site)?literal.slice(literal.lastIndexOf(site)+site.length):literal;
    if(/^(?:旁边?|附近|边上|对面|以[东西南北]|下游|上游|周围|隔壁|旁的|边的|那边的|附近的|的旁边)/.test(target))return false;
    if(status==='中断'){
        if(!closed.test(literal)||reopened.test(after)||limited.test(literal)||/桥面完好|依然完好|仍可通行|照常通行/.test(sentence))return false;
        // Do not transfer damage to an adjacent object or the whole site.
        if(literal.includes(site)&&!closed.test(target)&&!/被炸毁的|炸断了|炸毁了|封锁了|封闭了|冲断了/.test(literal.split(site)[0]))return false;
        if(/(?:仓库|房屋|楼房|车辆|卡车|民房|货船|小船|棚子|路灯|水管|树木|招牌|船只|栈桥|护栏|桥栏|栏杆|旁边|附近|隔壁|对面).{0,7}(?:炸|断|塌|垮|毁|封|关闭)/.test(target))return false;
        return !/(?:[桥渡站港门路])(?:也|被|已|的)?(?:炸|断|塌|垮|毁|封|关闭)/.test(target.replace(/^(?:的)?(?:大桥|桥身|桥梁|桥面|桥墩|渡口|山路)/,''));
    }
    if(status==='通行')return (reopened.test(literal)||/^(?:已|恢复)?通行[。.!！]?$/.test(target))&&!closed.test(literal)&&!closed.test(after)&&!limited.test(literal);
    if(status==='受限')return (limited.test(literal)||closed.test(literal))&&!/不受限|不限|解除.{0,4}(?:限制|限行|管制)|取消.{0,4}(?:限制|限行|管制)/.test(sentence);
    if(status==='危险')return /危险|险情|落石|山洪|洪水|火光冲天|起火|失火|着火|滑坡|爆炸|塌方|地雷|有毒|坍塌/.test(literal)&&!/无危险|没有危险|并不危险|解除|安全了/.test(sentence);
    if(status==='解除危险')return /解除|恢复安全|没有危险|已安全|不再危险|已扑灭|已排除/.test(literal)&&!/仍有|仍然|尚有|未解除|不能排除/.test(sentence);
    return false;
}
// Use the same visible story for the on-turn validator and optional
// recovery. Never forward an embedded variable payload or hidden reasoning.
export function analysisBody(value) {
    if(typeof value!=='string')return '';
    const clean=value
        .replace(/<!--[\s\S]*?(?:-->|$)/g,'\n')
        .replace(/<(think|thinking|analysis|reasoning|details|script|style|UpdateVariable|JSONPatch|SceneAtlas|SceneLocation|status_current_variable|StatusBlock|pre|code|iframe|svg|textarea)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi,'\n')
        .replace(/^ *(\x60{3,}|~{3,})[^\n]*\n[\s\S]*?(?:\n *\1[^\n]*|(?![\s\S]))/gm,'\n')
        .replace(/<[^>]*>/g,'\n').replace(/\{\{[^\n]*?\}\}/g,'')
        .replace(/<[^>\n]*$/g,'').replace(/\n{3,}/g,'\n\n').trim();
    return /[\p{L}\p{N}]/u.test(clean)?clean:'';
}

function extract(message) {
    const block=readSceneRecord(message);
    if(block?.kind!=='sceneatlas')return null;
    const payload=/<SceneAtlas>/i.test(block.prefix)?'':block.value;
    return validateRecord(analysisBody(block.prefix).slice(-40000),payload);
}

function relatedScene(narrative,quote,place,known){
    const index=narrative.lastIndexOf(normalize(quote));
    if(index<0)return false;
    const recent=narrative.slice(Math.max(0,index-180),index);
    const at=recent.lastIndexOf(normalize(place));
    if(at<0)return false;
    const segment=recent.slice(at+normalize(place).length);
    if(/另一(?:处|座|家)|转场|过了.{0,5}天|回忆|梦里|折返|离开|赶往|据说|照片|画中/.test(segment))return false;
    return !known.some(n=>n!==place&&n.length>1&&segment.includes(normalize(n)));
}
export function validateRecord(prose,value,current='',known=null) {
    const result={items:[],position:'',proof:'',issue:''};
    const reject=()=>({...result,issue:'地理更新格式无效，已跳过。'});
    if(typeof value!=='string'||value.length>1600)return reject();
    let data;
    try {data=JSON.parse(value)} catch {return reject()}
    if(!allowed(data,['位置','依据','变化'])||!Array.isArray(data.变化)||data.变化.length>3)return reject();
    const text=normalize(prose);
    const narrative=normalize(prose.replace(/[“「『"][^”」』"\n]*[”」』"]/g,'\n'));
    if(!narrative&&!text)return reject();
    const position=placeName(data.位置);
    const proof=evidence(narrative,data.依据);
    if(['原地','途中','未知'].includes(position))result.position=position;
    else if(position&&proof&&!uncertain.test(contextBefore(narrative,proof)+proof)&&!reportSource.test(contextBefore(narrative,proof)+proof)) {
        result.position=position;
        result.proof=proof;
        result.named=narrative.includes(normalize(position));
    } else result.issue='位置依据不足，已交给原有定位规则核对。';
    const keys=new Map();let accepted=0;
    for(const item of data.变化){
        if(!allowed(item,['地点','状态','来源','依据']))continue;
        // When a passage says e.g. "the gate reopened" without repeating
        // the name, only a known, unchanged current place can supply it.
        const status=item.状态;
        const here=current&&['原地',current].includes(position)&&status!=='发现'&&
            (item.地点==='此地'||item.地点===current)&&placeName(current)===current;
        const name=placeName(here?current:item.地点);
        if(!name||name.length<2||['原地','途中','未知','这里','那里'].includes(name)||!types.has(status)||
            !['亲见','传闻'].includes(item.来源))continue;
        const quote=evidence(text,item.依据);
        if(!quote||contradicts(status,quote))continue;
        if(!normalize(quote).includes(normalize(name))&&!here&&
            !(known&&position===name&&proof&&status!=='发现'&&relatedScene(narrative,quote,name,known)))continue;
        const prefix=contextBefore(text,quote);
        if(uncertain.test(prefix+quote))continue;
        const key=normalize(name)+'/'+types.get(status);
        const printed=status==='发现'&&/印着|刻着|印有|写着|题着|字样/.test(quote);
        const heard=item.来源==='传闻'||reportSource.test(prefix+quote)||(!printed&&!narrative.includes(normalize(quote)));
        if(!supports(status,quote,text,name,heard))continue;
        accepted++;
        if(heard&&keys.get(key)?.source==='亲见')continue;
        keys.set(key,{name,status,source:heard?'传闻':'亲见',quote});
    }
    result.items=[...keys.values()];
    if(data.变化.length!==accepted)result.issue+='有变化缺少有效出处，已跳过。';
    return result;
}

const parsed=new WeakMap();
export function changeSet(message) {
    if(!message||message.is_user||message.is_system||typeof message.mes!=='string')return null;
    const old=parsed.get(message);
    if(old?.text===message.mes)return old.data;
    const data=extract(message);
    parsed.set(message,{text:message.mes,data});
    return data;
}

// A player crossing a threshold is evidence of arrival, not of general
// public access. Only share a positive access change with explicit support.
export function checkedSupplement(text,value,current,known=[]) {
    const data=validateRecord(text,value,current,known);
    data.items=data.items.filter(r=>r.status!=='通行'||/通行|放行|解封|撤(?:了|去|掉|销|除|走)|开放|不再.{0,4}拦|恢复|通车|复航|重新开|已疏通|可以.{0,3}通过|允许.{0,5}过/.test(r.quote));
    return data;
}
export function mergedUpdate(message,entry,preferSupplement=false){
    const original=changeSet(message);
    const extra=entry?.repair;
    if(!extra||message?.is_user||message?.is_system)return original;
    const parsed=checkedSupplement(analysisBody(message?.mes).slice(-40000),extra.value,extra.current);
    if(parsed.issue)return original;
    const items=[...(original?.items||[])];
    for(const item of parsed.items){
        if(items.length===3)break;
        if(!items.some(r=>normalize(r.name)===normalize(item.name)&&types.get(r.status)===types.get(item.status)))
            items.push({...item,supplement:true});
    }
    const preferred=original?.position&&!preferSupplement?original:parsed;
    return {...preferred,items,issue:'',repaired:true};
}

export function reportedPosition(record,user,actor,names=[]) {
    if(!record?.position)return '';
    const {position,proof}=record;
    if(!proof)return position;
    const here=normalize(proof);
    const participant=(actor&&here.includes(normalize(actor)))||/玩家|主角|我们|咱们|你|两人|两个人|一行人/.test(proof);
    if(!participant||/遥望|眺望|远望|望向|目送|隔河|还没|没到|留在原地|未抵达|打算|准备|将要|正要|梦里|明天|想去/.test(proof))return '';
    if(!here.includes(normalize(position))&&names.some(n=>n?.length>1&&here.includes(normalize(n))&&!position.includes(n)))return '';
    return record.named||user?.is_user&&immediateIntent(user,position)?position:'';
}

// Model evidence stays on the matching message. Manual corrections keep
// only the place and two fixed choices, never a copy of the original reply.
function manualRow(name,status,source) {
    name=placeName(name);
    if(!name||name.length<2||['原地','途中','未知','这里','那里'].includes(name)||
        !types.has(status)||!['亲见','传闻'].includes(source))return null;
    return {name,status,source};
}
export function editReport(entry,name,status,source,message,visible,hidden){
    const row=manualRow(name,status,source);
    if(!row)return '请填写有效的地点名、状态和来源。';
    const key=normalize(row.name);
    const body=(readSceneRecord(message)?.prefix??message.mes).replace(/<(think|thinking|reasoning|analysis|details|script|style|UpdateVariable|JSONPatch)\b[^>]*>[\s\S]*?(?:<\/\1>|$)/gi,' ').replace(/<[^>]+>/g,' ');
    if(hidden.some(n=>key.includes(normalize(n)))||
        !visible.some(n=>normalize(n)===key)&&!normalize(body).includes(key))
        return '请填写这条回复中提到的地名或地图上已知的地点。';
    const rows=entry.manual??=[];
    let slot=rows.findIndex(r=>normalize(r.name)===key&&types.get(r.status)===types.get(row.status));
    if(slot===-1)slot=rows.length;
    if(slot>=3)return '每条回复可补记三项，可更正已有记录。';
    rows[slot]=row;entry.off&=~(1<<(slot+3));return '';
}
// A claim that a whole structure was destroyed is not a permanent
// edit or a verified closure. Require a separate decision for this swipe.
export function needsReview(item){
    if(!item||item.manual||item.source!=='亲见'||item.status!=='中断')return false;
    const text=item.quote||'';
    return /炸毁|炸断|炸塌|爆破|摧毁|夷为平地|完全损毁|彻底损毁|全毁|焚毁|烧毁|毁于/.test(text)||
        /(?:整座|整个建筑|整栋|整条|全部|彻底|完全).{0,14}(?:塌|垮|断裂|冲走|冲毁|毁坏)/.test(text);
}
export const reportLimit=96;
export function loadReports(value) {
    return Array.isArray(value)?value.slice(-reportLimit).filter(e=>Number.isSafeInteger(e?.i)&&e.i>=0&&
        typeof e.mark==='string'&&e.mark.length<=20).map(({i,mark,off,manual,repair,approved})=>({
        i,mark,off:Number.isInteger(off)?off&63:0,
        ...(Number.isInteger(approved)&&approved>0?{approved:approved&7}:{}),
        repair:typeof repair?.value==='string'&&repair.value.length<=1600?
            {value:repair.value,current:placeName(repair.current)}:undefined,
        manual:Array.isArray(manual)?manual.slice(0,3).map(r=>manualRow(r?.name,r?.status,r?.source)).filter(Boolean):[],
    })):[];
}
export function collectReports(entries,chat,world,visible,known,match) {
    if(!entries.length)return [];
    const seen=new Set(),out=[];
    const places=world?world.places:known;
    const byName=new Map();
    for(const p of places)for(const name of [p.name,...(p.aliases||[])]) {
        if(!name)continue;
        const key=normalize(name);
        if(!byName.has(key))byName.set(key,p);
        else if(byName.get(key)!==p)byName.set(key,null);
    }
    const allowedIds=new Set(visible.map(p=>p.id));
    const hidden=world?world.places.filter(p=>!allowedIds.has(p.id)).flatMap(p=>[p.name,...p.aliases]).map(normalize):[];
    const sorted=entries.filter(e=>match(chat,e)).sort((a,b)=>b.i-a.i);
    for(const entry of sorted){
        const record=mergedUpdate(chat[entry.i],entry);
        const manual=(entry.manual??[]).map((item,i)=>[i+3,{...item,manual:true}]);
        for(const [index,item] of [...manual,...(record?.items??[]).entries()]){
            const quote=normalize(item.quote||item.name);
            if(hidden.some(name=>quote.includes(name)))continue;
            const site=byName.get(normalize(item.name));
            const name=site?.name||item.name;
            const key=normalize(name)+'/'+types.get(item.status);
            const review=needsReview(item);
            const pending=review&&!(entry.approved&(1<<index));
            const source=pending?'待核':item.source;
            if(seen.has(key+'/'+source))continue;
            const ignored=!!(entry.off&(1<<index));
            if(!ignored) {
                seen.add(key+'/'+source);
                if(source==='亲见')seen.add(key+'/传闻');
            }
            out.push({...item,name,i:entry.i,index,mark:entry.mark,ignored,mapped:!!site,ambiguous:site===null,
                ...(review?{review,pending}:{})});
        }
    }
    return out;
}

export function reportLines(rows,point,nearby,story,budget,options) {
    if(!point||!rows.length||!options.sendEnvironment)return '';
    const names=new Set([point,...nearby].map(p=>p.name));
    const user=story.findLast(m=>m.is_user)?.mes||'';
    const optionsFor=r=>{
        const road=types.get(r.status)==='通行'||/桥|渡|道路|车站|港口|码头|高速|铁道/.test(r.name);
        if(road&&options.sendTransport===false)return false;
        if(!road&&(options.sendNature===false&&/[山峰岭河江湖海]/.test(r.name)||
            options.sendCulture===false&&!/[山峰岭河江湖海]/.test(r.name)))return false;
        if(options.worldId)return true;
        if(!options.infoRoads && (types.get(r.status)==='通行'||/桥|道路|车站|高速|铁道/.test(r.name)))return false;
        if(!options.infoWater && /[河江溪湖海渡港湾桥]|水库|码头/.test(r.name))return false;
        if(!options.infoTerrain && /[山峰岭]/.test(r.name))return false;
        return options.infoLand||types.get(r.status)==='通行';
    };
    const rank=r=>user.includes(r.name)?4:r.name===point.name?3:names.has(r.name)?2:1;
    const eligible=rows.filter(r=>!r.ignored&&!r.ambiguous&&optionsFor(r)&&
        (rank(r)>1||point.note?.includes(r.name)||!r.mapped&&r.i===options.recent))
        .sort((a,b)=>rank(b)-rank(a)||Number(b.source==='亲见')-Number(a.source==='亲见')||b.i-a.i);
    let result='',n=0;
    const sent=new Set();
    // Source labels, raw quotes, free notes and chat indices remain local.
    // Keep uncertainty in the geography itself, never promote a rumour.
    for(const r of eligible){
        const kind=types.get(r.status),key=normalize(r.name)+'/'+kind;
        if(sent.has(key))continue;
        const same=eligible.filter(q=>q.name===r.name&&types.get(q.status)===kind);
        const direct=same.find(q=>q.source==='亲见'&&!q.pending);
        const doubt=direct&&same.some(q=>q.i>direct.i&&q.status!==direct.status);
        const pending=kind==='通行'?'通行待核':kind==='风险'?'风险待核':'地名待核';
        let fact=direct?direct.status+(doubt?'，现况待核':''):pending;
        if(!r.mapped)fact+='，未定位';
        const part=(result?'；':'\n【地理变化】')+r.name+'（'+fact+'）';
        if(result.length+part.length<=budget){result+=part;n++;sent.add(key)}
        if(n>=3)break;
    }
    return result;
}

// One symbol per unambiguous visible place. Keep the other sources in
// the report list. An unverified rumour must not displace a firsthand warning.
export function reportSignals(rows) {
    const chosen=new Map();
    for(const r of rows){
        if(r.ignored||!r.mapped||r.status==='发现')continue;
        const heard=r.pending||r.source==='传闻',warning=['危险','受限','中断'].includes(r.status);
        const score=r.pending?2.5:heard?1:warning?3:2;
        if((chosen.get(r.name)?.score??0)>=score)continue;
        chosen.set(r.name,{score,icon:heard?'?':warning?'!':'✓',text:r.pending?'通行待核':r.source+' · '+r.status});
    }
    return chosen;
}
