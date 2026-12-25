import { label, relative, valid } from './geo.js';

const bad = /^(?:这里|那里|原地|附近|家里?|学校|教室|房间|门口|公司|楼下|楼上|城里|市区|酒店|车站|广场|店里|街上|路上|医院|咖啡店|办公室|宿舍|公园|超市|机场|餐厅|图书馆|对面|未知|不明|无|同上|当前位置|目的地|未设定|未指定|回家|某地|[东西南北]门|.+的(?:家|房间))$/;
const placeEnd = /(?:[站市省县区镇村路街町城桥河湖山岛湾港寺宫塔场园馆店院关门駅]|大学|学校|中心|大厦|码头|古镇|步道|大道|隧道|口岸|海滩|外滩|车站东口|车站西口)$/;
function candidate(text) {
    if (typeof text !== 'string') return '';
    const s = text.trim().replace(/^[「『【*]+|[」』】*]+$/g, '').replace(/(?:的)?(?:门口|门前|附近|旁边|里面|这里|外面|那里|一带|上空|前面|边上|内|了)$/, '').trim();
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

// Only an explicit player location field or a short arrival phrase may leave the browser.
export function detect(message, playerName = '') {
    if (!message || message.is_system) return '';
    const text = String(message.mes ?? '').slice(-6000)
        .replace(/<(think|thinking|details|script|style|UpdateVariable)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
        .replace(/<[^>]+>/g, '\n');
    const fields = [...text.matchAll(/(?:^|[\n【|［\[])\s*(?:📍\s*)?\**(?:当前地点|当前位置|所在地点|玩家位置|地点|位置|Location)\**\s*[:：]\s*\**([^\r\n|】\]，。；*]{2,40})/gim)];
    if (fields.length) return candidate(fields.at(-1)[1]);
    const clauses = text.replace(/[“「『"][^”」』"\n]*[”」』"]/g, ' ')
        .replace(/[^。！？!?\n；;]*[?？]/g, '').split(/[。！？!?\n；;]+/).reverse();
    for (const clause of clauses) {
        if (/回忆|梦[到见]|想起|希望|打算|记得|以前|假如|如果|准备|即将|明天|当年|曾经|昨天|还没|没有|未曾|不曾|差点|计划|要不要|想去|听说|回想|可能|会不会|是否|似乎|仿佛|要去|上次|当时|据说/.test(clause)) continue;
        for (let piece of clause.split(/[，,]/).reverse()) {
            piece = piece.trim().replace(/^[*（(]+|[*）)]+$/g, '');
            if (playerName && piece.startsWith(playerName)) piece = '你' + piece.slice(playerName.length);
            if (message.is_user === false && /^(我|我们)/.test(piece)) continue;
            const match = piece.match(/^(?:我们|咱们|你们|你|我)(?:终于|已经|刚刚|刚|现在|目前|此刻|顺利|总算|又|也|已|正){0,3}(?:抵达了?|到达了?|来到了?|走到了?|到(?:了|达)|走出(?:了)?|走进(?:了)?|回到(?:了)?|身处|位于|站在|置身于|正在|在)(.{2,40})$/);
            const from = piece.match(/^(?:我们|你们|你|我)从(.{2,30}?)(?:走了?出来|出来了?|出站了?)$/);
            if (!match && !from) continue;
            const raw = (match || from)[1].split(/(?:之后|停下|下车|等车|等人|散步|坐下|抬头|转身|吃饭|喝咖啡|出站|下了车|[，。！…—])/)[0];
            const name = candidate(raw);
            if (name && (placeEnd.test(name) || /^(?:北京|上海|广州|深圳|成都|杭州|重庆|武汉|南京|西安|天津|东京|香港|大阪|京都|伦敦|巴黎|纽约|首尔|台北|横滨|新宿|涩谷)$/.test(name))) return name;
        }
    }
    return '';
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
