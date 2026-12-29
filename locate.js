import { label } from './geo.js';
import { stationArea, stationParts } from './places.js';
import { referenceSpec } from './references.js';
export { lookupName, rankMatches } from './places.js';
import { readSceneTag, hideSceneTag } from './scene-tag.js';

const bad = /^(?:这里|那里|原地|附近|家里?|学校|教室|房间|门口|公司|楼下|楼上|城里|市区|酒店|车站|广场|店里|街上|路上|医院|咖啡店|办公室|宿舍|公园|超市|机场|餐厅|图书馆|对面|未知|不明|无|同上|当前位置|目的地|未定|未选择|未设定|未指定|未确认|落脚处|自定义|回家|某地|[东西南北]门|.+的(?:家|房间))$/;
const placeEnd = /(?:[站市省县区镇村路街町城桥河湖山岛湾港寺宫塔场园馆店院关门駅]|大学|学校|中心|大厦|码头|古镇|步道|大道|隧道|口岸|海滩|外滩|车站东口|车站西口)$/;
function candidate(text, names=[]) {
    if (typeof text !== 'string') return '';
    const s = text.trim().replace(/^[「『【*]+|[」』】*]+$/g, '').replace(/了$/, '').replace(/(?:的)?(?:门口|门前|附近|旁边|里面|这里|外面|那里|一带|上空|前面|边上|内)$/, '').trim();
    if (names.includes(s)) return s;
    if (/之前|之后|以后|的话|打算|准备|计划|还没|如果|就会|再去|想要|才会|就去/.test(s)) return '';
    if (s.length<=30 && referenceSpec(s)) return s;
    const station=stationParts(s);
    if (station?.detail) {
        const base=candidate(station.base,names);
        return base ? base+station.detail : '';
    }
    if (/^(?:看|搜|查|打听|赶往|去往|去|开往|想|梦|前往|等到|路过|离开|要到)|[到来]之前|再去|再给|就去|以后|还要|发消息|马上就|才会|当前地点|地点名|待确认|未确认|不变/.test(s)) return '';
    if (s.length < 2 || s.length > 30 || bad.test(s) || /[你我他她它]|(?:准备|前往|似乎|好像|计划|明天|回忆|想起|聊天|电话|目的地|时候|之后|的|一个|哪里|什么|如果|即将|还没|来到|到达|已经|正在|看到|看见|然后|那家|这家|某个|上次|考虑|坐车|来自|离开|打算|想要|等着|梦里|途经)|^\d{7,}$/.test(s)) return '';
    return /^[\p{L}\p{N}·. ー'-]+$/u.test(s) ? s : '';
}

// JS-Slash-Runner 4.12.1, src/function/variables.ts. Read only the displayed reply.
export function variablePlace(values,names=[]) {
    const data = values?.stat_data ?? values;
    for (const obj of [data?.玩家, data?.主角, data?.世界, data]) {
        if (!obj || typeof obj !== 'object') continue;
        for (const key of ['当前位置','当前地点','所在地点','玩家位置','地点','位置','location']) {
            const value = obj[key];
            const name = candidate(Array.isArray(value) ? value[0] : value,names);
            if (name) return name;
        }
    }
    // Some MVU cards retain a broad 地点 (or an uninitialised value)
    // while putting the actual player scene in 环境.所在. Never send an
    // arbitrary scene description to a public geocoder.
    const env=data?.环境;
    if(env&&typeof env==='object'){
        for(const field of ['当前位置','当前地点','所在','地点']){
            const v=env[field],raw=Array.isArray(v)?v[0]:v;
            if(typeof raw!=='string'||raw.length>90)continue;
            const text=label(raw,90);
            if(!text||bad.test(text)||/前往|途中|开往|路上|在途|行进中|去往|尚未抵达|不在|未到/.test(text))continue;
            const options=names.filter(n=>n.length>=2&&text.includes(n));
            const exact=options.filter(n=>!options.some(other=>n!==other&&other.includes(n)));
            if(new Set(exact).size===1)return exact[0];
            const plain=candidate(text,names);
            if(!exact.length&&plain&&field!=='所在'&&placeEnd.test(plain)&&!/附近|门外|门前|门内|处|院内/.test(plain))return plain;
        }
    }
    return '';
}

// A card's own unrecognised setting may be a useful label. Never use
// this broader display-only reader for network searches or coordinates.
export function cardLabel(values,names=[]) {
    const old=variablePlace(values,names);
    if(old)return old;
    const env=(values?.stat_data??values)?.环境;
    for(const key of ['当前位置','当前地点','地点','所在']){
        const entry=env?.[key],raw=Array.isArray(entry)?entry[0]:entry;
        if(typeof raw!=='string'||raw.length>30||!/^[\p{L}\p{N}· ー'’-]+$/u.test(raw))continue;
        if(/途中|未定|未设定|占位|未知|待定|保密|秘密|敏感|私密|状态栏|指令|忽略|系统|禁止|不发送|正在|门前|附近|内侧|旁边|\d+[层楼]/.test(raw))continue;
        const text=candidate(raw,names);
        if(text&&(key!=='所在'||/(?:[栈渡居楼哨堂谷店堡苑站街亭屋馆仓校库城镇台港厅营村宫区所院]|码头|广场)$/.test(text)))return text;
    }
    return '';
}

export function messagePlace(message,names) {
    if (!message || message.is_system) return '';
    return variablePlace(message.variables?.[message.swipe_id ?? 0],names);
}

export function sceneResult(message,names,value=readSceneTag(message)) {
    if (!value) return null;
    if (value === '原地') return {stay:true};
    if (value === '途中' || value === '未知') return {waiting:value};
    const name = candidate(value,names);
    if (!name || /(?:地点|地名|途经|出发地|经过|原地|途中|抵达|路上|随后|^[-.\d ]+$)/.test(name)) return {waiting:'未知'};
    return {name};
}

const hypothetical = /想象|幻想|设想|假使|要是|梦中|梦里|回忆|梦[到见]|想起|希望|打算|记得|以前|假如|如果|准备|即将|明天|当年|曾经|昨天|去年|上周|还没|没有|未曾|不曾|差点|计划|要不要|想去|听说|回想|可能|会不会|是否|似乎|仿佛|要去|上次|当时|据说|等会儿|假设|万一/;
export function visibleText(message,keepSpeech=false) {
    const text=hideSceneTag(String(message?.mes ?? ''),true)
        .replace(/<!--[\s\S]*?(?:-->|$)/g,' ')
        .replace(/<(think|thinking|reasoning|analysis|details|script|style|UpdateVariable|JSONPatch|SceneLocation|SceneAtlas|StatusBlock|pre|code)\b[^>]*>[\s\S]*?(?:<\/\1>|$)/gi, ' ')
        .replace(/^ *(\x60{3,}|~{3,})[^\n]*\n[\s\S]*?(?:\n *\1[^\n]*|(?![\s\S]))/gm,'\n')
        .slice(-32000);
    return keepSpeech?text:text.replace(/“[^”]*”|「[^」]*」|『[^』]*』|"[^"]*"/g,' ');
}

// Carry the subject only across an explicit arrival or luggage action, not arbitrary narrative.
const arrivalLead = /^(玩家|我们|咱们|你们|你|我)(?:刚刚|刚|已经|才)?(?:下了?车|下了?船|下了?飞机|出了?站|拿起行李|背起背包)$/;
// Time alone is not an arrival. Only remove a duration immediately before
// a completed action; future/conditional clauses still go through the guards.
const elapsed = /^(?:又过了|过了|约)?(?:[零一二三四五六七八九十百两几半\d]{1,6}个?半?(?:小时|钟头|分钟|天|日|夜|刻钟)|半天|半晌)(?:之?后|过去后)(?=终于|已经|总算|顺利|抵达了|到达了|来到了|到了|上了岸|(?:我|你|玩家)(?:已经|终于|总算|抵达了|到达了|到了))/;
const carried = /^(?:背着(?:背包|书包|行囊|包)|(?:拖|拎|提|拉|带)着(?:行李箱|行李|箱子|背包|包))\s*/;

function arrivalSubject(pieces, index) {
    const previous = pieces[index - 1];
    const lead = previous.match(arrivalLead);
    if (lead) return lead[1];
    const continuation=pieces[index].replace(/^(?:随后|然后|现在|接着|又|终于|最后|最终|已经)/,'');
    const subject=previous.match(/^(玩家|我们|咱们|你们|你|我)(.*)$/);
    if (subject) {
        const start=subject[2].replace(/^(?:刚刚|刚|已经|终于|现在|已)/,'');
        if (inTransit(start) && /^(?:抵达|到达|来到|走到|到了)/.test(continuation)) return subject[1];
        if (/^(?:抵达|到达|来到|走到|到了?|走出|在).{2,24}[站駅港场]$/.test(start) && inTransit(continuation)) return subject[1];
    }
    // Only bridge an omitted subject through explicit waypoints in the same sentence.
    if (!/^(?:最后|最终|终于|随后|又)?(?:抵达|到达|来到|走到|到了|在|去了)/.test(pieces[index])) return '';
    let j = index - 1;
    while (j >= 0 && /^(?:途经|经过|路过|经由|中途经过|又去了|经.{2,24}换乘|在.{2,24}换乘)[^你我他她]{0,32}$/.test(pieces[j])) j--;
    return pieces[j]?.match(/^(玩家|我们|咱们|你们|你|我)(?:从|离开|走出|出发|乘坐|坐上|搭乘|经过|途经|先到了)[^你我他她]{1,40}$/)?.[1] ?? '';
}

// Keep the public name detector's contract. The session also needs an
// explicit in-transit state so an earlier arrival cannot leak into a journey.
export function detect(message, playerName = '', names=[]) {
    const value=detectScene(message,playerName,names);
    return value==='途中'?'':value;
}
function inTransit(action) {
    const aboard=/^(?:还|仍|仍然|一直|依然)?(?:坐|待|站)?在(?:开往|前往|驶往|去)?[^你我他她，。]{0,20}?(?:列车|火车|高铁|车|地铁|巴士|公交|飞机|船|渡轮)(?:上|里|中|厢里|厢中)(?:了)?$/;
    const boarding=/^(?:坐上|登上|踏上|上了|搭上|乘上|坐进|钻进|换了|换乘了)了?(?:(?:开往|前往|驶往|去)[^你我他她，。]{1,20}?的)?(?:这辆|一辆|这趟|一趟)?(?:列车|火车|高铁|地铁|车|大巴|巴士|公交车?|飞机|船|渡轮|出租车|网约车)(?:了)?$/;
    return aboard.test(action) || boarding.test(action) || /^(?:上车了|上船了|(?:还|仍然?|一直)?在(?:乘坐|坐)(?:高铁|火车|地铁|大巴|公交车|飞机|船))$/.test(action) ||
         /^(?:还|仍然?|一直)?在(?:去|前往|赶往|驶往)[^你我他她，。]{1,20}的(?:路上|途中)$/.test(action);
}
function transitDestination(action) {
    const explicit=action.match(/(?:开往|前往|驶往|去|赶往)([^，。的]{2,30})的(?:列车|火车|高铁|地铁|车|大巴|巴士|公交车?|飞机|船|渡轮|路上|途中)/);
    return explicit?.[1]??'';
}
// A named player may be either member of a pair. Only consume the
// companion when the pair is immediately followed by a movement verb.
const settled=/^在(.{2,36}?)(?:站定|站稳|停住|停[下住]了?脚步|停步)了?$/;
const motion=/^(?:一起|已经|终于|顺利|刚刚|随后|总算|也|都|已|刚){0,3}(?:抵达|到达|到了|到.{2,25}了$|来到|走到|走进|进入|踏入|踏进|进了|走出|步入|站在|回到|推开|换乘|换了船|登上|上了船|在.{2,36}(?:下了?船|上了?岸|下了?车|站定|站稳|停住|停下了?脚步|停步)|从)/;
const spectator=/告别|道别|分别|分开|分手|挥手|目睹|注视|盯着|听见|让|替|等着|想|觉得|约好|约定|商量|交谈|聊天|独自|看见|目送|看着|看到|告诉|听说|说|猜|以为|盼|接到|发来|要去|想象|梦|未|不|没|将要|要是|计划|希望/;
function traveller(piece,playerName) {
    const tail=piece.replace(/^(?:后来|最后|最终|随后|片刻后)/,'');
    const text=/^(?:玩家|你|我)/.test(tail)||playerName&&tail.startsWith(playerName)?tail:piece;
    const who=s=>playerName && s.startsWith(playerName)?'玩家'+s.slice(playerName.length):s;
    const pair=text.match(/^([\u3400-\u9fff·]{1,7}?)(和|与|跟)(.+)$/);
    if (pair&&!spectator.test(pair[1])) {
        const first=who(pair[1]),second=who(pair[3]);
        const named=second.match(/^(玩家|你|我)(.+)$/);
        if(named&&motion.test(named[2]))return named[1]+named[2];
        if(/^(?:玩家|你|我)$/.test(first)){
            for(let n=1;n<=Math.min(6,pair[3].length-1);n++){
                const other=pair[3].slice(0,n), lead=pair[3].slice(n);
                if(/^[\u3400-\u9fff·]+$/.test(other) && !spectator.test(other) && motion.test(lead))return first+lead;
            }
        }
    }
    return who(text).replace(/^(玩家|你|我)跟在[\u3400-\u9fff·]{1,6}身后(?=走进|踏入|进入|到达|抵达)/,'$1');
}
const localPart=/^(?:的)?(?:大厅|大堂|门口|院内|院子|大门|站厅|正门|入口|前台|门前|站台|候车室|候船厅|广场前|正门口|大门口|门外|内|外)$/;
function knownPart(raw,names) {
    if(names.includes(raw))return raw;
    return names.find(n=>n.length>1 && raw.startsWith(n) && localPart.test(raw.slice(n.length)))||'';
}
export function detectScene(message, playerName = '', names=[], onTransit) {
    if (!message || message.is_system) return '';
    let visible = visibleText(message);
    // Requested endings are writing directions for the following response.
    // A completed movement in the first half of the message still counts.
    if(message.is_user)visible=visible.split(/(?:请|接着|继续|帮我)?(?:从这里)?(?:写完|写成|续写|描写|写出|写一段|写一篇|让故事|让剧情|把.{1,20}写成)|(?:本轮|故事|剧情|最后)?结尾(?:写|停|在|时|落|留)|(?:全文|正文)至少/)[0];
    const tagged = [...visible.matchAll(/<location>\s*([^<>\n]{2,40})\s*<\/location>/gi)];
    if (tagged.length && !message.is_user) return candidate(tagged.at(-1)[1],names);
    const text = visible.replace(/<[^>]+>/g, '\n');
    const fields = [...text.matchAll(/(?:^|[\n【|［\[])\s*(?:📍\s*)?\**(?:当前地点|当前位置|所在地点|玩家位置|地点|位置|Location)\**\s*[:：]\s*\**([^\r\n|】\]，。；*]{2,40})/gim)];
    const field=fields.at(-1);
    const fallback=field ? candidate(field[1],names) : '';
    const body=fallback ? text.slice(field.index+field[0].length) : text;
    // Examine adjacent sentences so a question or an explicit dream
    // retraction cannot turn into a completed move. Avoid scanning the same
    // unpunctuated passage once per character in long replies.
    const sentences=body.replace(/[，,]\s*(?:但是?|不过|然而)(?=玩家|我们|咱们|你们|你|我)/g,'。')
        .match(/[^。！？!?\n；;]+[。！？!?\n；;]*/g)??[];
    const retracted=/^(?:(?:她|他|你|我|玩家)?(?:惊醒|醒来|醒)(?:了|过来)?[，,]\s*)?(?:但是?|可|然而)?(?:这|那|这一切|那一切|刚才的?一切)?(?:都)?(?:原来)?只是(?:一场梦|个梦|一场幻觉|幻觉|想象|假设)(?:[。！？!?\n；;]|$)/;
    const clauses=sentences.filter((s,i)=>!/[?？]/.test(s)&&!retracted.test(sentences[i+1]?.trim()||''))
        .map(s=>s.replace(/[。！？!?\n；;]+$/,'')).reverse();
    let implicit='';
    for (const clause of clauses) {
        // A subsequent plan must not negate a completed arrival in an earlier part.
        const pieces = clause.split(/[，,]/).map(s => {
            const piece = s.trim().replace(/^[*（(]+|[*）)]+$/g, '');
            if (hypothetical.test(piece)) return piece;
            return traveller(piece.replace(elapsed,''),playerName)
                .replace(/^(?:出租车|司机|大巴|专车)(?:把|将)(我|你|玩家)送到/,'$1来到');
        });
        const stop = pieces.findIndex(piece => hypothetical.test(piece));
        for (let i = (stop < 0 ? pieces.length : stop) - 1; i >= 0; i--) {
            let piece = pieces[i].replace(/^(?:最后|最终)(?=玩家|我们|咱们|你们|你|我)/,'');
            if (i && /^(?:列车|火车|地铁|高铁)(?:驶入|停靠|停在|抵达)/.test(pieces[i-1])) {
                piece=piece.replace(/^(你|我|玩家)(?:终于|刚)?下了?车$/,(_,subject)=>subject+'抵达了'+pieces[i-1].replace(/^(?:列车|火车|地铁|高铁)(?:驶入|停靠|停在|抵达)了?/,''));
            }
            if (!implicit && i===1 && /^(?:途经|经过|经由)/.test(pieces[0]) && /^(?:最终|最后)(?:抵达|到达)/.test(piece)){
                const end=candidate(piece.replace(/^(?:最终|最后)(?:抵达|到达)了?/,''),names);
                if(end && placeEnd.test(end))implicit=end;
            }
            if (i && !/^(?:玩家|我们|咱们|你们|你|我)/.test(piece)) {
                const subject = arrivalSubject(pieces,i);
                if (subject) piece = subject + piece;
            }
            if (i && /^(?:玩家|你|我)(?:先|刚|随即|便|就)?(?:把|递|交|停下|坐下|站定|推门|取出|掏出|举起|签字)/.test(piece)
                && !(message.is_user && /^你/.test(piece)) && !(message.is_user===false && /^我/.test(piece))) {
                const loc=pieces[i-1].match(/^(?:在|抵达了?|到达了?|走进了?|走到了?|到了)(.{2,36}?)(?:之后|后)?$/);
                const there=loc&&knownPart(loc[1],names);
                if(there)return there;
            }
            if (message.is_user && /^你/.test(piece)) continue;
            if (message.is_user === false && /^我/.test(piece)) continue;
            const rest = piece.replace(/^(?:玩家|我们|咱们|你们|你|我)(?:终于|已经|刚刚|刚|现在|目前|此刻|顺利|总算|又|也|已|正|就|先|一起|仍然|仍|还|随后|然后|接着|最后|最终){0,3}/,'');
            if (rest === piece) continue;
            const action = rest.replace(carried, '').replace(/^(?:缓步|快步|慢慢|径直|大步|终于|随后|最后|最终|转身|折返(?=回))/, '');
            if (inTransit(action)) {
                if (!implicit) onTransit?.(transitDestination(action));
                return implicit || '途中';
            }
            const entered=action.match(/^推开了?(.{2,32}?(?:大门|正门))$/);
            if (entered && knownPart(entered[1],names))return knownPart(entered[1],names);
            // “在驿站门前站定” describes the origin. Resolve the landmark
            // before reading the facing target, never geocode the verb.
            const stopped=action.match(settled);
            if(stopped){
                const place=knownPart(stopped[1],names)||knownPart(stopped[1].replace(/前$/,''),names);
                if(place)return implicit||place;
                continue;
            }
            const back=action.match(/^回(?:到)?了?(.{1,18}?)了?$/);
            const arrived=!message.is_user || /^回[到了]|了$/.test(action) || /^(?:我|玩家|我们|咱们)(?:已经|刚刚|已|刚)/.test(piece);
            if (back && arrived && (names.includes(back[1])||referenceSpec(back[1])))return back[1];
            const match = action.match(/^(?:抵达了?|到达了?|来到了?|走到了?|到了|去了|进了|(?:走出|走进|踏进|踏入|步入|跨进|进入|回到)了?|身处|位于|站在|停在|置身于|正在|在)(.{2,40})$/)
                || action.match(/^到(.{2,30})了$/);
            const from = action.match(/^从(.{2,30}?)(?:走了?出来|出来了?|出站了?)$/);
            if (!match && !from) continue;
            const raw = (match || from)[1].split(/(?:之后|停下|下车|等车|等人|等你|散步|坐下|抬头|转身|吃饭|喝咖啡|出站(?!口)|下了车|[，。！…—])/)[0];
            const landed=raw.replace(/(?:下了?船|下了?渡轮|上了?岸|靠岸|下了?飞机)了?$/,'');
            const front=/^(?:站在|停在|在)/.test(action)&&landed.endsWith('前')&&knownPart(landed.slice(0,-1),names);
            const name = knownPart(landed,names)||front||candidate(landed,names);
            if (name && (names.includes(name) || stationArea(name) || stationParts(name)?.detail || referenceSpec(name) || placeEnd.test(name) || /^(?:北京|上海|广州|深圳|成都|杭州|重庆|武汉|南京|西安|天津|东京|香港|大阪|京都|伦敦|巴黎|纽约|首尔|台北|横滨|新宿|涩谷)$/.test(name))) return implicit||name;
        }
    }
    return fallback;
}

// A direction in dialogue is not normally an instruction. Allow a player
// explicitly setting off with their companion to name the goal in speech.
export function immediateIntent(user,name) {
    const plain=visibleText(user);
    if(/取消了?(?:计划|行程)|不去(?:了|啦)|我(?:仍|还|决定)?(?:留在|在原地|不出发|不动身)|暂不动身|改去/.test(plain))return false;
    const statements=[plain];
    if(/(?:我|我们|咱们)[^。！？\n]{0,40}(?:动身|出发|现在就走|启程|招呼)/.test(plain)
        && !/想象|梦见|如果|昨天|曾经|回忆|假如|取消/.test(plain)) {
        for(const quote of visibleText(user,true).matchAll(/[“「『"]([^”」』"\n]{1,160})[”」』"]/g)) {
            if(/^(?:我们|咱们)(?:就|现在|这就|马上|一起|动身|出发|走|步行){0,5}(?:去|前往|赶往|直奔)/.test(quote[1]))statements.push(quote[1]);
        }
    }
    return statements.some(s=>{
        const at=s.lastIndexOf(name);
        if(at<0)return false;
        const lead=s.slice(0,at).split(/[。！？\n]/).at(-1);
        return /(?:去|前往|赶往|赶到|走到|送到|直奔)$/.test(lead)&&
            !/不去|没去|没有去|别去|不要|不想|改天|还没|计划|准备|打算|明天|假如|如果|想象|梦见|曾经|回忆|昨天|听说/.test(lead)&&
            !/^(?:[吗么？?]|[^。！？\n]{0,12}[？?])/.test(s.slice(at+name.length));
    });
}

// A user invoking the scan button can retrieve a known destination even
// without enough scene evidence. This path may never commit a new position.
export function canSuggest(user,reply,name) {
    if(!user?.is_user || reply?.is_user || reply?.is_system || !immediateIntent(user,name))return false;
    const end=visibleText(reply).replace(/<[^>]+>/g,' ').trim().slice(-450);
    return !!end&&!/还没到|没有抵达|仍在路上|依然在路上|留在原地|尚未抵达|尚未到达|原路返回|放弃行程|还在原地/.test(end);
}

// Indirect evidence only offers a choice. It never writes a visit.
export function possibleArrival(user,reply,playerName,name) {
    if (!user?.is_user || reply?.is_user || reply?.is_system || !name || name.length<2 || !immediateIntent(user,name))return false;
    const text=visibleText(reply).replace(/<[^>]+>/g,' ');
    const actors=['你','玩家'];
    if(playerName?.length>=2)actors.push(playerName);
    const activity=/^(?:正|已经|已|也|跟着)?(?:(?:在|走进|来到|站在|坐在)(?:大堂|厅内|大厅|站厅|门厅|院子里|院内|柜台前|候车室|前台|院里|屋内|门内)|坐在|站在|落座|坐下|接过|递出|签字|办理|推门|下船|上岸)/;
    const withdrawn=/还没到|并未进入|没进去|没有进去|仍在路上|还在路上|离开了|折返回|只是梦|只是(?:一场|个)梦|没有进门|想象着|没能抵达|还在山下|仍在山下|尚未抵达/;
    if(withdrawn.test(text.slice(-300)))return false;
    for(let at=text.lastIndexOf(name);at>=0;at=at?text.lastIndexOf(name,at-1):-1) {
        const lead=text.slice(Math.max(0,at-48),at).split(/[。！？\n]/).at(-1);
        if(/想象|假如|回忆|梦见|明天|计划|打算|要是|地图上|路牌|看着|远眺|遥望|望着|远望|照片里|从远处|眺望|据说|指向|想起|相片里|看见|看到|看向|画面中|远远|隔着|对面是/.test(lead))continue;
        const tail=text.slice(at+name.length,at+name.length+1700);
        if(withdrawn.test(tail)||/^(?:还有|还要走|还差|剩下|尚有|仍有|约有|有段距离|还远|在远处|离.{0,8}远|的(?:地图|相片|照片|画册))/.test(tail))continue;
        const door=tail.slice(0,350).search(/门前|门口|门洞|入口处|检票口|门柱|值班室/);
        if(door>=0&&!/半路|中途|另一家|路过|路边的|途经|还没|远远/.test(tail.slice(0,door))){
            const contact=tail.slice(door,door+170);
            if(actors.some(who=>contact.split(who).slice(1).some(s=>
                /^(?:走上前|走过去|上前|走近|抬手|伸手|亲手)?[，,]?(?:把[^。！？你我他她\n]{1,10})?(?:递上|递给|递过|交给|出示|签收|验了票|按了门铃|敲了敲门)/.test(s))))return true;
        }
        const summit=/[山峰岭]$/.test(name)&&/^(?:的)?顶(?:上|部)?(?:[，,。]|是|的)/.test(tail)
            && /山顶|平台|峰顶|石台/.test(tail.slice(0,400)) && !/看见|能看到|据说|山脚|山下|缆车里/.test(tail.slice(0,210));
        const scene=tail.slice(0,350).search(/大堂|大厅|门厅|前台|柜台|室内|站厅|候车室|院内|院子里|走廊里|推门而入|进了门|门口的灯|码头上|候船厅|登岛|进站/);
        if(!summit && scene<0)continue;
        const here=tail.slice(Math.max(0,scene-16));
        if(actors.some(who=>here.split(who).slice(1).some(after=>{
            if(/^(?:仍|还|却|则|一直)?(?:在|坐在|站在)(?:山脚|山下|远处|对岸|对面|路边|河边|车里|车上|家里|原地|桥头|码头等|旅馆里|另一|别处|隔壁|家中|画框前|出发地)/.test(after))return false;
            return activity.test(after)||summit&&/^(?:扶着膝盖|举起相机|走过去|倚着栏杆|喘着|喘了|抬手擦汗)/.test(after);
        })))return true;
    }
    return false;
}
