import {visibleText} from './locate.js';
import {focusFor} from './geo.js';
import {referenceSpec} from './references.js';
import {isFerry, matchesGoal, planFor} from './intent.js';

// Only neighbouring, visible narration may connect a named setting to
// the player's own arrival. A destination, a description or an NPC alone
// is deliberately insufficient. Never return a string for remote lookup.
const unreal=/假如|如果|要是|或许|可能|想象|梦(?:见|到|中|里)|回想|回忆|想起|记得|讲起往事|从前|上次|曾经|昨天|当年|明天|打算|准备|计划|照片|画面|听说|据说|没有|没能|还没|尚未|并未|差点|要不要|仿佛|好像/;
const retracted=/只是一?场?梦|只是个梦|做了?一?[个场]梦|幻想|幻觉|惊醒|梦醒|醒了|并没有到|没有进去|还未到|并未进入|未曾到过/;
const departure=/^(?:却|也|又|已经|随后|仍|还|终于|正|转身|独自|跟着|匆匆|决定){0,3}(?:离开|走出|折返|下山|回到|赶往|乘上|登上|动身|出发|仍在路上|在(?:原地|山下|山脚|远处|途中|路上)|没有进去|还没到)/;
const admission=/^(?:也|才|刚刚|刚|一|已经|已|终于|跟着|随后|推门|抬脚|迈步){0,3}(?:进了?门|推门而入|走了?进去|跨进了?门|跨过了?门槛|踏进了?门|进了店|(?:走进|步入|进入)(?:了)?(?:店里|屋里|店内|厅内|大堂|大厅|院内|屋内))(?!前|之前|以后再|的话|时才发现没)/;
const elsewhere=/对面|对岸|隔壁|别家|另一家|另一座|远处|尚未进|折返|旁边(?:的|是)|没有进|电话|远望|远眺|隔着|对街|路过|途经/;
const ascent=/^(?:也|才|刚刚|刚|已|终于|跟着|随后|一路|正|还在){0,3}(?:爬到|爬上|攀上|登上|爬了|沿着山道|往上爬|向上爬|爬坡|上山|在半山腰)/;
const present=/^(?:也|才|刚刚|刚|已|终于|随后|跟着){0,3}(?:把|将|放下|坐下|站在|抬手|扶着|捡起|举起|拿出|掏出|解开|打开|蹲下|登顶|喘|俯瞰|往下看|向下看|走上|来到|在(?:山顶|峰顶|岭顶|顶上))/;
const summit=/^(?:终于|总算|已经|一起|随后|这才|两人|二人|一行人){0,3}(?:到了|爬到了?|登上了?|抵达了?)(?:山顶|岭顶|峰顶|顶峰|山巅|峰巅)(?:上|后)?$|^(?:终于|总算|成功)?登顶了?$/;

// A player who asked to go somewhere may already be performing the
// requested activity inside a named venue, without an explicit “entered”.
function activityAt(place,detail,goals){
    if(!goals.length)return;
    if(isFerry(place)&&goals.some(g=>g==='过河'||g==='临水')&&/^(?:船班|航班|班次|时刻|告示|候船)/.test(detail))return 'ferry';
    if(!/^(?:在|坐落|位于|门脸|门头|店内|大堂|柜台|大厅|大门|房间|铺面|店门)/.test(detail))return;
    if(goals.includes('住宿')&&matchesGoal(place,'住宿'))return 'stay';
    if(goals.some(g=>['餐饮','咖啡','避雨'].includes(g)&&matchesGoal(place,g)))return 'table';
}
function onsite(kind,evidence,action,next){
    if(!action)return false;
    switch(kind){
        case 'stay':return /(?:柜台|前台|大堂)/.test(evidence)&&/钥匙|房卡|入住/.test(evidence)&&
            /^(?:跟着|也|刚|已经)?(?:上楼|走上楼|(?:拿到|接过)了?房卡|打开房门|办好入住|推开房门)/.test(action);
        case 'table':return /楼上|店内|堂内|屋里|餐厅里|茶水/.test(evidence)&&/桌|座位/.test(evidence)&&
            /^(?:先|已|刚|已经)?(?:把.{1,14}(?:摊|搁|放|铺)在桌上|在.{0,8}桌[前旁边]坐下|落了?座|叫来(?:伙计|服务员))/.test(action);
        case 'ferry':return /渡口|候船|码头/.test(evidence)&&/告示|班次|时刻表/.test(evidence)&&
            (/^(?:走近|凑近|凑过去|走过去|挤到|掏出船票)/.test(action) ||
            /^(?:把|将|拎着|抱着|放下)/.test(action)&&/^(?:凑近|凑过去|走近)(?:看|读)/.test(next));
        default:return false;
    }
}
export function arrivalFromProse(message,player,places,user) {
    if(!message || message.is_user || message.is_system || !places.length)return;
    const text=visibleText(message).replace(/<[^>]*>/g,' ').trim();
    if(!text||retracted.test(text)||!/(?:进|跨|楼|门|桌|顶|峰巅|山巅|船|渡|入住|座)/.test(text))return;
    const request=user?.is_user&&!user.is_system?visibleText(user,true).slice(-1800):'';
    const goals=/(?:一起|跟着|一块)(?:去|走|过去|出发)|等到[了达]|到了|现在就走|动身/.test(request)&&
        !/不去|别去|暂不|取消|不动身|不出发|别出发|先不|先别|如果|假设|想象|假如|回忆|原地/.test(request)?planFor(request).goals:[];
    const actors=[player,'玩家','你们','你'].filter(Boolean).sort((a,b)=>b.length-a.length);
    const clauses=[];
    for(const part of text.matchAll(/[^。！!？?，,；;：:\n]+[。！!？?，,；;：:\n]*/gu)){
        const s=part[0].replace(/[。！!？?，,；;：:\n]+$/u,'').trim().replace(/^(?:随后|后来|最终|紧接着|这时|这会儿)/,'');
        if(!s)continue;
        const who=actors.find(a=>s.startsWith(a));
        clauses.push({s,at:part.index,action:who?s.slice(who.length):'',unsafe:unreal.test(s)||/[?？]/.test(part[0])});
    }
    const lastExit=clauses.findLastIndex(c=>departure.test(c.action));
    const hits=new Set();
    const names=new Map();
    for(const p of places){
        if(!p.name||p.name.length<2||!text.includes(p.name))continue;
        // Even two real sites sharing a spelling are not one destination.
        names.set(p.name,names.has(p.name)?null:p);
    }
    if(!names.size)return;
    // Crossing another named scene breaks the link to the earlier doorway.
    const labels=[...names.keys()].sort((a,b)=>b.length-a.length);
    for(const c of clauses)if(!c.action)c.site=labels.find(n=>c.s.startsWith(n));
    for(const [name,p] of names){
        if(!p)continue;
        for(let i=lastExit+1;i<clauses.length;i++){
            const c=clauses[i];
            if(c.unsafe||c.site!==name||clauses[i-1]?.unsafe)continue;
            const detail=c.s.slice(name.length).replace(/^的/,'');
            const mountain=/[岭山峰岳]$/.test(name)&&/^(?:山道|山路|石阶|山坡|山腰|半山腰|登山道|上山路)/.test(detail);
            const door=/^(?:铺面|店门|大门|正门|门扉|门板|门口|门前|大厅|大堂|店内|柜台|前厅|门廊|门脸|橱窗)/.test(detail);
            const kind=activityAt(p,detail,goals);
            if(!mountain&&!door&&!kind||elsewhere.test(detail))continue;
            let climbed=false,top=false;
            for(let j=i+1;j<clauses.length;j++){
                const d=clauses[j];
                if(d.at-c.at>(mountain?3200:kind?360:200))break;
                // Landmarks seen from the summit do not change the scene.
                const view=mountain&&top&&/看|望|眺/.test(clauses[j-1].s);
                if(d.site&&d.site!==name&&!view||elsewhere.test(d.s)||departure.test(d.action))break;
                if(d.unsafe)continue;
                if(mountain){
                    if(ascent.test(d.action))climbed=true;
                    if(climbed && summit.test(d.action||d.s))top=true;
                    if(!top||!present.test(d.action))continue;
                }else if(!(door&&admission.test(d.action))&&!(kind&&onsite(kind,text.slice(c.at,d.at),d.action,clauses[j+1]?.s)))continue;
                hits.add(p);
                break;
            }
        }
    }
    if(hits.size===1)return hits.values().next().value;
}

// Revisit cues are ranking hints only. Look at the original chat on demand;
// do not add excerpts, embeddings or another copy of the log to the save.
function returnPhrase(line,completed) {
    if(!/回|折返/.test(line)||/算了|改去|改道|改往|不去了|取消|换一家/.test(line))return;
    if(completed){
        if(/[?？]|假设|如果|假如|原来是|取消|只是在|等我|以后|再说|醒来|的话|会不会|梦里|想象|回忆/.test(line))return;
        // Only the player's own completed action may move a pin. Speech,
        // unnamed intentions and questions are ranking hints at most.
        const actual=line.match(/^(?:我|我们|咱们|玩家)(?:(?:已经|刚刚|刚|已|终于)回到了?|回到了)([^,。!:;\n]{2,42})/);
        if(!actual||/吧|吗|想要|计划/.test(actual[1]))return;
        return actual[1].replace(/了$/,'');
    }
    for(const clause of line.split(/[。!?;,:“”「」『』"\n]/u).reverse()){
        const match=clause.trim().match(/^(?:那就|不如|好吧|还是|现在|先|再|一起|我|我们|咱们|大家|要|想|打算|准备|就|去|得|请|带我|陪我|跟我|带我们|决定){0,8}(?:返回|回到|回|折返)(.{2,58})$/u);
        if(match)return match[1].split(/吧|好吗|好不好|怎么样|行不行|看看|一趟|坐坐|怎么走|多远|的方向/)[0];
    }
}

function visitEvidence(stops,index,chat,activity) {
    if(!activity)return true;
    const {i}=stops[index];
    // The action may be in the arrival or the next exchanges at that stop.
    // Do not attribute the request to leave to the place being left.
    const next=stops[index+1]?.i ?? chat.length-1;
    const end=Math.min(i+6,next-(chat[next-1]?.is_user?1:0),chat.length-1);
    const words=m=>!m||m.is_system?'':visibleText(m,!!m.is_user).replace(/<[^>]*>/g,' ')
        .slice(0,5000).split(/[。！？!?；;\n]/).filter(s=>!unreal.test(s)&&!/不想|不去|没去|不用|从未|取消|只是打算/.test(s))
        .join(' ');
    const arrive=words(chat[i]);
    const task=!chat[i]?.is_user&&chat[i-1]?.is_user?words(chat[i-1]):'';
    const action=activity.replace(/[了过]$/,'');
    if(action.length<2)return false;
    const match=text=>text.includes(action)||['了','过','完','好'].some(word=>text.includes(action[0]+word+action.slice(1)));
    if(match(arrive))return true;
    if(match(task)&&arrive.includes(action[0])&&arrive.includes(action.slice(1)))return true;
    // A request such as “晾纸” may describe the object as “湿账页”
    // in the same turn. Require both the verb and the specific object.
    if(action.length>=3 && task.includes(action[0]) && arrive.includes(action.slice(1)) &&
        task.includes(action.slice(1)))return true;
    for(let j=i+1;j<end;j++)if(match(words(chat[j])))return true;
    return false;
}

export function revisitTarget(user,stops,chat,completed=false) {
    if(!user?.is_user||user.is_system||!stops.length)return;
    const line=visibleText(user,!completed).normalize('NFKC').trim().slice(-1800);
    // An object described at the opening can identify the old stop,
    // not its own coordinates. Never treat “回去取” as an arrival.
    if(!completed&&/(?:最开始|最初|一开始)的/.test(line)&&/回去[拿取找]/.test(line)&&
        !/不回|别回|不要|不去|算了|改去|假如|如果|让他|让她/.test(line)){
        const item=line.match(/(?:最开始|最初|一开始)的([\p{L}]{2,8}?)(?:上面|下面|底下|旁边|附近|里面|那里|里|上|下)[了呢吗。,”」\s]?/u)?.[1];
        if(item&&visitEvidence(stops,0,chat,item))return stops[0].point;
    }
    const phrase=returnPhrase(line,completed)?.replace(/^(?:我们|咱们|我)(?=上|最|之|刚|第|先)/,'');
    if(!phrase)return;
    const visited=stops.map(s=>s.point);
    const named=focusFor('回'+phrase,[...new Set(visited)],true);
    if(named)return named;
    if(/^(?:上一站|上一个地方|上一处)$/.test(phrase))return stops.at(-2)?.point;
    if(/^(?:最初|最早|最开始|一开始)的?(?:地方|位置|出发点|起点)$/.test(phrase))return stops[0].point;
    const query=phrase.replace(/的(地方|地点|位置)$/,'的那个$1');
    const match=query.match(/^(最开始|最初|最早|第一次|头一次|一开始|上一次|上次|刚才|之前|先前|上回|刚刚|最近)?(.{0,14}?)的?(那[家个座间处所片]|上一[家个座间处所])(.{0,10})$/u);
    if(!match)return;
    const [,time,verb,which,noun]=match;
    const filter=referenceSpec('那家'+noun)?.filter;
    if(!filter||completed&&!time&&!verb)return;
    const activity=verb.replace(/^(?:我们|咱们|我)/,'').replace(/^(?:去过|去的|到过|去|住过)$/,'');
    const first=/^最(?:初|早|开始)$|^(?:第一次|头一次|一开始)$/.test(time);
    const recent=/^(?:上一?次|上回|刚才|刚刚|最近)$/.test(time)||which.startsWith('上');
    let found;
    for(let i=0;i<stops.length;i++){
        const p=stops[i].point;
        if(!filter(p)||!visitEvidence(stops,i,chat,activity))continue;
        if(first)return p;
        if(found&&found.name!==p.name&&!recent)return;
        found=p;
    }
    return found;
}
