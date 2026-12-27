// Only the normal story reply supplies the end-of-turn position. No extra model request.
export const TAG_RULE = '【行迹·位置记录】所有正文、摘要和选项结束后，最后独立一行输出一次 <SceneLocation>地点</SceneLocation>。只填本轮结束时玩家本人已经实际抵达的一个明确地名，保留站名等限定词。忽略出发地、路过地点、计划、回忆和他人去向。尚在路上填“途中”，位置没变填“原地”，无法判断填“未知”。不写引号、解释或其他内容。';

// MVU may append a footer after generation. Preserve every character of
// those blocks and strip only this extension's own trailing record.
const footer=/[ \t\r\n]*(?:<StatusPlaceHolderImpl\s*\/>|<UpdateVariable\b[^>]*>(?:(?!<\/?UpdateVariable\b)[\s\S])*<\/UpdateVariable>)[ \t\r\n]*$/i;
const tail=/(?:^|\r?\n)[ \t\u3000]*(\*\*|__|)<(SceneLocation|SceneAtlas)>([^<>]{1,1600})<\/\2>\1[ \t\u3000\r\n]*$/i;
function eligible(prefix) {
    if ((prefix.match(/^ *(?:\x60{3,}|~{3,})/gm)?.length??0)%2)return false;
    return !/<(think|thinking|analysis|reasoning|details|script|style|UpdateVariable)\b[^>]*>(?:(?!<\/\1>)[\s\S])*$/i.test(prefix);
}
function ending(text) {
    if (typeof text!=='string'||!/<scene(?:location|atlas)>/i.test(text))return null;
    let end=text;
    for(let n=0;n<4;n++) {
        if(!/<\/UpdateVariable>\s*$|<StatusPlaceHolderImpl\s*\/>\s*$/i.test(end))break;
        const m=end.match(footer);
        if(!m)break;
        end=end.slice(0,m.index);
    }
    const m=end.match(tail);
    if(!m||!eligible(end.slice(0,m.index)))return null;
    const kind=m[2].toLowerCase(),value=m[3].trim();
    if(kind==='scenelocation'&&(!value||value.length>60||/[\r\n]/.test(value)))return null;
    return {kind,value,prefix:end.slice(0,m.index),suffix:text.slice(end.length)};
}

export function readSceneRecord(message) {
    return !message||message.is_user||message.is_system?null:ending(message.mes);
}
export function readSceneTag(message) {
    const row=readSceneRecord(message);
    return row?.kind==='scenelocation'?row.value:'';
}

export function hideSceneTag(text, streaming=false) {
    const row=ending(text);
    if(row)return row.prefix+row.suffix;
    if(!streaming||typeof text!=='string')return text;
    const i=text.lastIndexOf('\n');
    const last=text.slice(i+1).trimStart().replace(/^(?:\*\*|__)/,'').toLowerCase();
    if(last.length>=2&&(['<scenelocation>','<sceneatlas>'].some(t=>t.startsWith(last))||
        /^<scene(?:location|atlas)>[^<>]{0,1600}(?:<\/?[a-z]*)?$/.test(last))&&eligible(text.slice(0,Math.max(0,i))))
        return text.slice(0,Math.max(0,i));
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
    const rule=typeof requestTag==='string'?requestTag:requestTag?TAG_RULE:'';
    if (!rule || !chat.length || chat.some(m=>m.role==='system' && m.content===rule)) return;
    const insert = chat.at(-1).role === 'assistant' ? chat.length - 1 : chat.length;
    chat.splice(insert,0,{role:'system',content:rule});
}
