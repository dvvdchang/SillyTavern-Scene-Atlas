// Only the normal story reply supplies the end-of-turn position. No extra model request.
export const TAG_RULE = '【行迹·位置记录】所有正文、摘要和选项结束后，最后独立一行输出一次 <SceneLocation>地点</SceneLocation>。只填本轮结束时玩家本人已经实际抵达的一个明确地名，保留站名等限定词。忽略出发地、路过地点、计划、回忆和他人去向。尚在路上填“途中”，位置没变填“原地”，无法判断填“未知”。不写引号、解释或其他内容。';

const tail = /(?:^|\r?\n)[ \t]*<SceneLocation>\s*([^<>\r\n]{1,60}?)\s*<\/SceneLocation>\s*$/i;
function ending(text) {
    if (typeof text !== 'string' || !/<scenelocation>/i.test(text.slice(-180))) return null;
    const match = text.match(tail);
    if (!match) return null;
    const before = text.slice(0,match.index);
    // Don't interpret examples in unfinished Markdown or reasoning blocks.
    if ((before.match(/^ *(?:\x60{3,}|~{3,})/gm)?.length ?? 0) % 2) return null;
    if (/<(think|thinking|details|script|style|UpdateVariable)\b[^>]*>(?:(?!<\/\1>)[\s\S])*$/i.test(before)) return null;
    return match;
}

export function readSceneTag(message) {
    if (!message || message.is_user || message.is_system) return '';
    return ending(message.mes)?.[1].trim() ?? '';
}

export function hideSceneTag(text, streaming = false) {
    const match = ending(text);
    if (match) return text.slice(0,match.index);
    if (!streaming || typeof text !== 'string') return text;
    const i = text.lastIndexOf('\n');
    const last = text.slice(i + 1).trimStart().toLowerCase();
    if (last.length >= 2 && ('<scenelocation>'.startsWith(last) ||
        /^<scenelocation>[^<>\r\n]{0,62}(?:<\/?[a-z]*)?$/.test(last))) {
        return text.slice(0,Math.max(0,i));
    }
    return text;
}

// 1.19's formatter exposes addHook but not removeHook. Register once and release the predicate on unload.
const bindings = new WeakMap();
export function bindSceneFormatter(formatter, enabled) {
    if (!formatter?.addHook || !formatter.stage?.BEFORE_REGEX) return null;
    let binding = bindings.get(formatter);
    if (!binding) {
        binding = {enabled:null};
        formatter.addHook((text,meta) => {
            if (meta.isUser || meta.isReasoning || meta.isSystem || !binding.enabled?.()) return text;
            return hideSceneTag(text, true);
        }, {stage:formatter.stage.BEFORE_REGEX,order:0});
        bindings.set(formatter,binding);
    }
    binding.enabled = enabled;
    return () => { if (binding.enabled === enabled) binding.enabled = null; };
}

// Work on the assembled API prompt only. The original messages stay intact for swipes and edits.
export function prepareScenePrompt(data, requestTag) {
    if (!Array.isArray(data?.chat) || data.dryRun) return;
    const chat = data.chat;
    for (let i = 0; i < chat.length; i++) {
        const item = chat[i];
        if (item.role !== 'assistant') continue;
        if (typeof item.content === 'string') {
            const content = hideSceneTag(item.content);
            if (content !== item.content) chat[i] = {...item,content};
        } else if (Array.isArray(item.content)) {
            chat[i] = {...item,content:item.content.map(p =>
                p?.type === 'text' ? {...p,text:hideSceneTag(p.text)} : p)};
        }
    }
    if (!requestTag || !chat.length || chat.some(m=>m.role==='system' && m.content===TAG_RULE)) return;
    const insert = chat.at(-1).role === 'assistant' ? chat.length - 1 : chat.length;
    chat.splice(insert,0,{role:'system',content:TAG_RULE});
}
