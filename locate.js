import { label, relative, valid } from './geo.js';

const bad = /^(?:这里|那里|原地|附近|家里?|学校|教室|房间|门口|公司|楼下|楼上|城里|市区|酒店|车站|广场|店里|街上|路上|医院|咖啡店|办公室|宿舍|公园|超市|机场|餐厅|图书馆|对面|未知|不明|无|同上|当前位置|目的地|未设定|未指定|回家|某地|[东西南北]门|.+的(?:家|房间))$/;
const placeEnd = /(?:[站市省县区镇村路街町城桥河湖山岛湾港寺宫塔场园馆店院关门駅]|大学|学校|中心|大厦|码头|古镇|步道|大道|隧道|口岸|海滩|外滩|车站东口|车站西口)$/;
function candidate(text) {
    if (typeof text !== 'string') return '';
    const s = text.trim().replace(/^[「『【*]+|[」』】*]+$/g, '').replace(/了$/, '').replace(/(?:的)?(?:门口|门前|附近|旁边|里面|这里|外面|那里|一带|上空|前面|边上|内|(?<=站)[东西南北]口)$/, '').trim();
    if (/^(?:看|搜|查|打听|赶往|去往|去|开往|想|梦|前往|等到|路过|离开|要到)|[到来]之前|再去|再给|就去|以后|还要|发消息|马上就|才会|当前地点|地点名|待确认|未确认|不变/.test(s)) return '';
    if (s.length < 2 || s.length > 30 || bad.test(s) || /[你我他她它]|(?:准备|前往|似乎|好像|计划|明天|回忆|想起|聊天|电话|目的地|时候|之后|的|一个|哪里|什么|如果|即将|还没|来到|到达|已经|正在|看到|看见|然后|那家|这家|某个|上次|考虑|坐车|来自|离开|打算|想要|等着|梦里|途经)|^\d{7,}$/.test(s)) return '';
    return /^[\p{L}\p{N}·. ー'-]+$/u.test(s) ? s : '';
}

// JS-Slash-Runner 4.12.1, src/function/variables.ts. Read only the displayed reply.
export function variablePlace(values) {
    const data = values?.stat_data ?? values;
    for (const obj of [data?.玩家, data?.主角, data?.世界, data]) {
        if (!obj || typeof obj !== 'object') continue;
        for (const key of ['当前位置','当前地点','所在地点','玩家位置','地点','位置','location']) {
            const value = obj[key];
            const name = candidate(Array.isArray(value) ? value[0] : value);
            if (name) return name;
        }
    }
    return '';
}

export function messagePlace(message) {
    if (!message || message.is_system) return '';
    return variablePlace(message.variables?.[message.swipe_id ?? 0]);
}

const hypothetical = /回忆|梦[到见]|想起|希望|打算|记得|以前|假如|如果|准备|即将|明天|当年|曾经|昨天|去年|上周|还没|没有|未曾|不曾|差点|计划|要不要|想去|听说|回想|可能|会不会|是否|似乎|仿佛|要去|上次|当时|据说|等会儿|假设|万一/;
function visibleText(message) {
    return String(message.mes ?? '')
        .replace(/<(think|thinking|details|script|style|UpdateVariable)\b[^>]*>[\s\S]*?(?:<\/\1>|$)/gi, '')
        .slice(-6000).replace(/[“「『"][^”」』"\n]*[”」』"]/g, ' ');
}

export function detect(message, playerName = '') {
    if (!message || message.is_system) return '';
    const visible = visibleText(message);
    const tagged = [...visible.matchAll(/<location>\s*([^<>\n]{2,40})\s*<\/location>/gi)];
    if (tagged.length && !message.is_user) return candidate(tagged.at(-1)[1]);
    const text = visible.replace(/<[^>]+>/g, '\n');
    const fields = [...text.matchAll(/(?:^|[\n【|［\[])\s*(?:📍\s*)?\**(?:当前地点|当前位置|所在地点|玩家位置|地点|位置|Location)\**\s*[:：]\s*\**([^\r\n|】\]，。；*]{2,40})/gim)];
    if (fields.length) return candidate(fields.at(-1)[1]);
    const clauses = text.replace(/[^。！？!?\n；;]*[?？]/g, '').split(/[。！？!?\n；;]+/).reverse();
    for (const clause of clauses) {
        // A subsequent plan must not negate a completed arrival in an earlier part.
        const pieces = clause.split(/[，,]/);
        const stop = pieces.findIndex(piece => hypothetical.test(piece));
        for (let piece of pieces.slice(0,stop < 0 ? pieces.length : stop).reverse()) {
            piece = piece.trim().replace(/^[*（(]+|[*）)]+$/g, '');
            if (playerName && piece.startsWith(playerName)) piece = '玩家' + piece.slice(playerName.length);
            if (message.is_user && /^你/.test(piece)) continue;
            if (message.is_user === false && /^我/.test(piece)) continue;
            const action = piece.replace(/^(?:玩家|我们|咱们|你们|你|我)(?:终于|已经|刚刚|刚|现在|目前|此刻|顺利|总算|又|也|已|正){0,3}/,'');
            if (action === piece) continue;
            const match = action.match(/^(?:抵达了?|到达了?|来到了?|走到了?|到了|走出(?:了)?|走进(?:了)?|回到(?:了)?|身处|位于|站在|置身于|正在|在)(.{2,40})$/)
                || action.match(/^到(.{2,30})了$/);
            const from = action.match(/^从(.{2,30}?)(?:走了?出来|出来了?|出站了?)$/);
            if (!match && !from) continue;
            const raw = (match || from)[1].split(/(?:之后|停下|下车|等车|等人|等你|散步|坐下|抬头|转身|吃饭|喝咖啡|出站|下了车|[，。！…—])/)[0];
            const name = candidate(raw);
            if (name && (placeEnd.test(name) || /^(?:北京|上海|广州|深圳|成都|杭州|重庆|武汉|南京|西安|天津|东京|香港|大阪|京都|伦敦|巴黎|纽约|首尔|台北|横滨|新宿|涩谷)$/.test(name))) return name;
        }
    }
    return '';
}

// Ask only about an unresolved movement by the player, never the whole chat.
export function motionFragment(message) {
    if (!message || message.is_system) return '';
    const who = message.is_user ? /我|咱们/ : /你/;
    return visibleText(message).split(/[。！!；;\n]/).reverse().map(s=>s.trim()).find(s =>
        s.length <= 180 && who.test(s) && !hypothetical.test(s) && !/[<>?？]|未到|别去|还在|前往|想要|不曾|打听|尚未/.test(s) &&
        /下了?车|下了?船|踏入|踏进|步入|走出|抵达|来到|下了?飞机|钻出|跨进|落地|到站|驶入|踏上|穿过/.test(s)) || '';
}

export async function inferLocal(fragment, isUser, signal, request = fetch) {
    const response = await request('http://127.0.0.1:11434/api/chat', {
        method:'POST', credentials:'omit', referrerPolicy:'no-referrer', redirect:'error',
        signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
        headers:{'Content-Type':'application/json'},
        body:JSON.stringify({
            model:'qwen3.5:4b', stream:false, think:false, keep_alive:'2m',
            options:{temperature:0,num_predict:48,num_ctx:8192},
            format:{type:'object',properties:{place:{type:'string'}},required:['place']},
            messages:[
                {role:'system',content:'只提取玩家已经到达的当前地点。玩家用“'+(isUser?'我':'你')+'”指代。从原文逐字截取一个完整地名，不含方位、动作或说明。其他人、途中、计划、回忆、否定、地点不明都返回空字符串。只输出 JSON 对象，字段 place。'},
                {role:'user',content:fragment},
            ],
        }),
    });
    if (!response.ok) throw new Error('Ollama '+response.status);
    const answer = JSON.parse((await response.json()).message.content);
    const name = candidate(answer.place);
    return name && name.length <= 20 && fragment.includes(name) && !/踏入|踏进|步入|跨进|穿过|落地|下车|下船|钻出|走出|驶入/.test(name) ? name : '';
}

const aliases = new Map([
    ['东京', '東京'], ['东京站', '東京'], ['东京车站', '東京'], ['東京駅', '東京'],
    ['涩谷', '渋谷'], ['涩谷站', '渋谷'], ['新宿站', '新宿'], ['大阪站', '大阪'],
    ['秋叶原', '秋葉原'], ['秋叶原站', '秋葉原'], ['京都站', '京都'], ['池袋站','池袋'],
    ['巴黎','Paris'], ['伦敦','London'], ['纽约','New York'], ['首尔','서울'],
]);
export const lookupName = name => aliases.get(name) || name;
const station = p => /^(station|train_station|bus_station|halt)$/.test(p.type);
const city = p => /^(city|town|province|state|administrative|municipality)$/.test(p.type);
const norm = s => label(s).replace(/\s+/g, '').toLowerCase();

export function rankMatches(name, points, origin) {
    const alias = lookupName(name);
    const candidates = points.filter(valid).map(p => {
        const equal = norm(p.name) === norm(alias) || norm(p.name) === norm(name);
        const matchCity = alias !== name && city(p) && norm(p.name).replace(/[都市]$/, '') === norm(alias);
        const wantsStation = /[站駅]$/.test(name);
        const exact = wantsStation ? equal && station(p) : (equal || matchCity) && !/^(steps|footway|service|platform|path)$/.test(p.type)
            && (alias === name || city(p) || /^(suburb|quarter|neighbourhood|district)$/.test(p.type));
        return { ...p, exact, away: valid(origin) ? relative(origin, p).distance : Infinity };
    }).sort((a,b) => Number(b.exact) - Number(a.exact) || a.away - b.away);
    const first = candidates[0];
    const ambiguous = first && candidates.some(p => p.exact && relative(first, p).distance > 300);
    const tooFar = first && valid(origin) && first.away > 80000;
    const auto = first?.exact && !ambiguous && !tooFar && label(name).length >= 2 &&
        (!/^(village|hamlet|locality|isolated_dwelling)$/.test(first.type) || name.endsWith('村'));
    return { candidates, auto: auto ? { ...first, name } : null };
}
