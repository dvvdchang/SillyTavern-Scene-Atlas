import { label } from './geo.js';
import { stationArea, stationParts } from './places.js';
import { referenceSpec } from './references.js';
export { lookupName, rankMatches } from './places.js';
import { readSceneTag } from './scene-tag.js';

const bad = /^(?:这里|那里|原地|附近|家里?|学校|教室|房间|门口|公司|楼下|楼上|城里|市区|酒店|车站|广场|店里|街上|路上|医院|咖啡店|办公室|宿舍|公园|超市|机场|餐厅|图书馆|对面|未知|不明|无|同上|当前位置|目的地|未设定|未指定|回家|某地|[东西南北]门|.+的(?:家|房间))$/;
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
export function variablePlace(values,names) {
    const data = values?.stat_data ?? values;
    for (const obj of [data?.玩家, data?.主角, data?.世界, data]) {
        if (!obj || typeof obj !== 'object') continue;
        for (const key of ['当前位置','当前地点','所在地点','玩家位置','地点','位置','location']) {
            const value = obj[key];
            const name = candidate(Array.isArray(value) ? value[0] : value,names);
            if (name) return name;
        }
    }
    return '';
}

export function messagePlace(message,names) {
    if (!message || message.is_system) return '';
    return variablePlace(message.variables?.[message.swipe_id ?? 0],names);
}

export function sceneResult(message,names) {
    const value = readSceneTag(message);
    if (!value) return null;
    if (value === '原地') return {stay:true};
    if (value === '途中' || value === '未知') return {waiting:value};
    const name = candidate(value,names);
    if (!name || /(?:地点|地名|途经|出发地|经过|原地|途中|抵达|路上|随后|^[-.\d ]+$)/.test(name)) return {waiting:'未知'};
    return {name};
}

const hypothetical = /回忆|梦[到见]|想起|希望|打算|记得|以前|假如|如果|准备|即将|明天|当年|曾经|昨天|去年|上周|还没|没有|未曾|不曾|差点|计划|要不要|想去|听说|回想|可能|会不会|是否|似乎|仿佛|要去|上次|当时|据说|等会儿|假设|万一/;
function visibleText(message) {
    return String(message.mes ?? '')
        .replace(/<(think|thinking|details|script|style|UpdateVariable)\b[^>]*>[\s\S]*?(?:<\/\1>|$)/gi, '')
        .slice(-32000).replace(/[“「『"][^”」』"\n]*[”」』"]/g, ' ');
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
    const boarding=/^(?:坐上|登上|上了|搭上|乘上|坐进|钻进|换了|换乘了)了?(?:(?:开往|前往|驶往|去)[^你我他她，。]{1,20}?的)?(?:这辆|一辆|这趟|一趟)?(?:列车|火车|高铁|地铁|车|大巴|巴士|公交车?|飞机|船|渡轮|出租车|网约车)(?:了)?$/;
    return aboard.test(action) || boarding.test(action) || /^(?:上车了|上船了|(?:还|仍然?|一直)?在(?:乘坐|坐)(?:高铁|火车|地铁|大巴|公交车|飞机|船))$/.test(action) ||
         /^(?:还|仍然?|一直)?在(?:去|前往|赶往|驶往)[^你我他她，。]{1,20}的(?:路上|途中)$/.test(action);
}
function transitDestination(action) {
    const explicit=action.match(/(?:开往|前往|驶往|去|赶往)([^，。的]{2,30})的(?:列车|火车|高铁|地铁|车|大巴|巴士|公交车?|飞机|船|渡轮|路上|途中)/);
    return explicit?.[1]??'';
}
export function detectScene(message, playerName = '', names=[], onTransit) {
    if (!message || message.is_system) return '';
    const visible = visibleText(message);
    const tagged = [...visible.matchAll(/<location>\s*([^<>\n]{2,40})\s*<\/location>/gi)];
    if (tagged.length && !message.is_user) return candidate(tagged.at(-1)[1],names);
    const text = visible.replace(/<[^>]+>/g, '\n');
    const fields = [...text.matchAll(/(?:^|[\n【|［\[])\s*(?:📍\s*)?\**(?:当前地点|当前位置|所在地点|玩家位置|地点|位置|Location)\**\s*[:：]\s*\**([^\r\n|】\]，。；*]{2,40})/gim)];
    const field=fields.at(-1);
    const fallback=field ? candidate(field[1],names) : '';
    const body=fallback ? text.slice(field.index+field[0].length) : text;
    const clauses = body.replace(/[，,]\s*(?:但是?|不过|然而)(?=玩家|我们|咱们|你们|你|我)/g,'。').replace(/[^。！？!?\n；;]*[?？]/g, '').split(/[。！？!?\n；;]+/).reverse();
    let implicit='';
    for (const clause of clauses) {
        // A subsequent plan must not negate a completed arrival in an earlier part.
        const pieces = clause.split(/[，,]/).map(s => {
            const piece = s.trim().replace(/^[*（(]+|[*）)]+$/g, '');
            const named=playerName && piece.startsWith(playerName)?'玩家'+piece.slice(playerName.length):piece;
            if (hypothetical.test(named)) return named;
            return named.replace(elapsed,'').replace(/^(玩家|我|你)(?:和|与|跟)[\u3400-\u9fff]{1,5}?(?=(?:一起)?(?:从|抵达|到达|换了船|换乘了|上了船|登上了|在.{2,30}(?:下了?船|上了?岸|下了?车)))/,'$1')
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
            if (message.is_user && /^你/.test(piece)) continue;
            if (message.is_user === false && /^我/.test(piece)) continue;
            const rest = piece.replace(/^(?:玩家|我们|咱们|你们|你|我)(?:终于|已经|刚刚|刚|现在|目前|此刻|顺利|总算|又|也|已|正|就|先|一起|仍然|仍|还|随后|然后|接着|最后|最终){0,3}/,'');
            if (rest === piece) continue;
            const action = rest.replace(carried, '').replace(/^(?:缓步|快步|慢慢|径直|大步|终于|随后|最后|最终)/, '');
            if (inTransit(action)) {
                if (!implicit) onTransit?.(transitDestination(action));
                return implicit || '途中';
            }
            const back=action.match(/^回(?:到)?了?(.{1,18}?)了?$/);
            if (back && (names.includes(back[1])||referenceSpec(back[1])))return back[1];
            const match = action.match(/^(?:抵达了?|到达了?|来到了?|走到了?|到了|去了|进了|(?:走出|走进|踏进|踏入|步入|跨进|进入|回到)了?|身处|位于|站在|停在|置身于|正在|在)(.{2,40})$/)
                || action.match(/^到(.{2,30})了$/);
            const from = action.match(/^从(.{2,30}?)(?:走了?出来|出来了?|出站了?)$/);
            if (!match && !from) continue;
            const raw = (match || from)[1].split(/(?:之后|停下|下车|等车|等人|等你|散步|坐下|抬头|转身|吃饭|喝咖啡|出站(?!口)|下了车|[，。！…—])/)[0];
            const landed=raw.replace(/(?:下了?船|下了?渡轮|上了?岸|靠岸|下了?飞机)了?$/,'');
            const name = candidate(landed,names);
            if (name && (names.includes(name) || stationArea(name) || stationParts(name)?.detail || referenceSpec(name) || placeEnd.test(name) || /^(?:北京|上海|广州|深圳|成都|杭州|重庆|武汉|南京|西安|天津|东京|香港|大阪|京都|伦敦|巴黎|纽约|首尔|台北|横滨|新宿|涩谷)$/.test(name))) return implicit||name;
        }
    }
    return fallback;
}

// If a requested end marker is missing, never convert a glimpse of a
// landmark into an arrival. A change of scene plus the player's presence
// can justify asking about a previously known, explicitly intended target.
export function possibleArrival(user,reply,playerName,name) {
    if (!user?.is_user || reply?.is_user || reply?.is_system || !name || name.length<2)return false;
    const intent=visibleText(user);
    const pos=intent.lastIndexOf(name);
    if(pos<0)return false;
    const lead=intent.slice(0,pos).split(/[。！？\n]/).at(-1);
    if(!/(?:去|前往|赶往|赶到|走到|送到|直奔)$/.test(lead) ||
        /不去|没去|别去|不要|不想|改天|还没|计划|准备|打算|明天|假如|如果|想象|梦见/.test(lead) ||
        /^[吗？?]/.test(intent.slice(pos+name.length)))return false;
    let text=visibleText(reply).replace(/<[^>]+>/g,' ').replace(/[“「『"][^”」』"\n]*[”」』"]/g,' ');
    const at=text.lastIndexOf(name);
    if(at<0 || /想象|假如|回忆|梦见|明天|计划|打算|要是/.test(text.slice(Math.max(0,at-28),at)))return false;
    const tail=text.slice(at+name.length);
    if(!/(?:大堂|大厅|门厅|前台|柜台|室内|站厅|候车室|院内|院子里|走廊里|推门而入|进了门)/.test(tail.slice(0,320)))return false;
    if(/还没到|并未进入|没进去|没有进去|仍在路上|还在路上|离开了|折返回/.test(tail))return false;
    const actors=['你','玩家'];
    if(playerName?.length>=2)actors.push(playerName);
    return actors.some(who=>tail.split(who).slice(1).some(after=>/^(?:正|已|已经|也|跟着|在)?(?:坐在|站在|落座|起身|走进|坐下|接过|递出|签字|办理|推门)/.test(after)));
}
