// ST 1.19's context.saveMetadata() waits before it chooses a chat. During
// that wait a switch may clear the message array and select another file.
// The exported native writers instead capture their payload synchronously.
// Use only ST's already-loaded same-origin modules, never our own save API.
function browserHost(){
    const entry=new URL('script.js',document.baseURI);
    if(entry.origin!==location.origin||!Array.from(document.scripts).some(s=>
        s.type==='module'&&s.src===entry.href))return null;
    return Promise.all([import(entry.href),import(new URL('scripts/group-chats.js',entry).href)])
        .then(([core,group])=>({core,group}));
}
export function chatWriter(get,loadHost=browserHost){
    let ready=null;
    const host=()=>ready??=Promise.resolve().then(loadHost).catch(()=>null);
    const headless=loadHost===browserHost&&(typeof document==='undefined'||!get().getCurrentChatId);
    return {
        schedule(){
            if(headless)get().saveMetadataDebounced?.();
            else void host();
            return !headless;
        },
        async write(fresh){
            if(!fresh())return 'stale';
            // The isolated preview and offline test host have no ST document.
            if(headless){
                await get().saveMetadata?.();
                return 'saved';
            }
            const before=get();
            const id=before.getCurrentChatId(),owner=before.groupId??before.characterId;
            if(!id||owner==null||!before.chat?.length)return 'stale';
            const state=await host();
            if(!fresh())return 'stale';
            if(!state)return 'unavailable';
            const {core,group}=state;
            const ctx=get();
            if(id!==ctx.getCurrentChatId()||ctx.groupId!==before.groupId||
                (ctx.groupId==null&&ctx.characterId!==before.characterId)||
                !ctx.chat?.length||core.chat!==ctx.chat||core.chat_metadata!==ctx.chatMetadata||
                group.selected_group!==ctx.groupId)return 'stale';
            if(core.isChatSaving||core.isGenerating?.())return 'busy';
            // There must be no await between the final identity checks and
            // calling the native snapshot writer. Keep its integrity checks.
            if(ctx.groupId!=null){
                if(typeof group.saveGroupChat!=='function')return 'unavailable';
                if(group.groups?.find(g=>g.id==ctx.groupId)?.chat_id!==id)return 'stale';
                await group.saveGroupChat(ctx.groupId,true);
            }else{
                if(typeof core.saveChat!=='function')return 'unavailable';
                if(core.this_chid!==ctx.characterId||core.characters?.[ctx.characterId]?.chat!==id)return 'stale';
                await core.saveChat({chatName:id});
            }
            return 'saved';
        },
    };
}
