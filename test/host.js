// Minimal in-memory SillyTavern context for offline tests.
export function host() {
    const hooks = new Map();
    const events = ['CHAT_CHANGED','APP_READY','MESSAGE_SENT','MESSAGE_RECEIVED','MESSAGE_SWIPED','MESSAGE_UPDATED',
        'MESSAGE_EDITED','MESSAGE_DELETED','GENERATION_STOPPED','GENERATION_AFTER_COMMANDS',
        'GENERATION_ENDED','CHAT_COMPLETION_PROMPT_READY'];
    const formatters = [];
    const ctx = {
        mainApi: 'openai',
        messageFormatter: {
            stage:{BEFORE_REGEX:'beforeRegex'},
            addHook(fn,options) { if (options.stage === 'beforeRegex') formatters.push(fn); },
            render(text,meta={}) { return formatters.reduce((value,fn)=>fn(value,meta),text); },
            count:()=>formatters.length,
        },
        eventSource: {
            on(key, fn) { if (!hooks.has(key)) hooks.set(key, new Set()); hooks.get(key).add(fn); },
            removeListener(key, fn) { hooks.get(key)?.delete(fn); },
            async emit(key, ...args) { for (const fn of hooks.get(key) ?? []) await fn(...args); },
        },
        name1:'玩家', name2:'旅人', characterId:1, chatId:'A', chatMetadata:{}, chat:[],
        eventTypes:Object.fromEntries(events.map(e => [e,e])),
        setExtensionPrompt(...args) { this.args = args; this.prompt = args[1]; },
        saveMetadataDebounced() { this.saves = (this.saves ?? 0) + 1; },
    };
    const chats = new Map();
    ctx.change = async id => {
        chats.set(ctx.chatId, { chat:ctx.chat, chatMetadata:ctx.chatMetadata });
        Object.assign(ctx, chats.get(id) || { chat:[], chatMetadata:{} }, { chatId:id, name2:'旅人 · ' + id });
        await ctx.eventSource.emit('CHAT_CHANGED',id);
    };
    ctx.add = async (mes, user = false) => {
        ctx.chat.push({ mes, is_user:user, swipe_id:0 });
        await ctx.eventSource.emit(user ? 'MESSAGE_SENT' : 'MESSAGE_RECEIVED',ctx.chat.length-1);
    };
    ctx.listenerCount = () => [...hooks.values()].reduce((sum, group) => sum + group.size,0);
    return ctx;
}
