import {test} from 'node:test';
import assert from 'node:assert/strict';
import {chatWriter} from '../writer.js';
import {session} from '../session.js';
import {host} from './host.js';

function fixture(groupId=null) {
    const calls=[],get=()=>({...ctx,getCurrentChatId:()=>ctx.chatId});
    const ctx={groupId,characterId:'1',chatId:'甲',chat:[{mes:'开场'}],chatMetadata:{stamp:'甲'}};
    const core={chat:ctx.chat,chat_metadata:ctx.chatMetadata,this_chid:ctx.characterId,characters:{'1':{chat:'甲'}},
        saveChat:async opts=>calls.push(['solo',opts.chatName,ctx.chat.length,ctx.chatMetadata.stamp,opts.force])};
    const group={selected_group:groupId,groups:[{id:'22',chat_id:'甲'}],
        saveGroupChat:async(id,save,force)=>calls.push(['group',id,ctx.chat.length,ctx.chatMetadata.stamp,save,force])};
    let release;
    const delayed=new Promise(ok=>{release=()=>ok({core,group})});
    const writer=chatWriter(get,()=>delayed);assert.equal(writer.schedule(),true);
    return {ctx,core,group,calls,writer,release};
}
const yes=()=>true;
test('保存宿主模块就绪前切到另一张卡，不能把空消息或另一张卡的内容写进存档',async()=>{
    for(const groupId of [null,'22']){
        const {writer,release,ctx,core,calls,group}=fixture(groupId);
        const pending=writer.write(yes);
        ctx.chat.splice(0);ctx.chatMetadata={};ctx.chatId='乙';ctx.characterId='2';
        core.this_chid='2';core.characters['2']={chat:'乙'};core.chat_metadata=ctx.chatMetadata;
        group.selected_group=ctx.groupId=groupId?'33':null;
        release();
        assert.equal(await pending,'stale');assert.deepEqual(calls,[]);
    }
});
test('快速切换群聊分支、同角色的其他存档、清空和重建消息容器时撤回旧写入',async()=>{
    for(const change of ['group','file','role','empty','reset','pointer','channel','inactive','unmounted']){
        const {writer,release,ctx,core,group,calls}=fixture(change==='group'?'22':null);
        let valid=true;
        const pending=writer.write(()=>valid);
        if(change==='group')group.groups[0].chat_id='乙';
        if(change==='file')core.characters[1].chat='乙';
        if(change==='role')core.this_chid='2';
        if(change==='empty')ctx.chat.length=0;
        if(change==='reset')ctx.chat=[];
        if(change==='pointer')ctx.chatMetadata={};
        if(change==='channel')group.selected_group='22';
        if(change==='inactive')ctx.chatId='乙';
        if(change==='unmounted')valid=false;
        release();assert.equal(await pending,'stale',change);assert.deepEqual(calls,[]);
    }
});
test('正常单聊、群聊使用酒馆原生写入，保持角色、聊天名和完整性保护',async()=>{
    for(const id of [null,'22']){
        const {writer,release,calls}=fixture(id);release();
        assert.equal(await writer.write(yes),'saved');
        assert.deepEqual(calls,id?[['group','22',1,'甲',true,undefined]]:[['solo','甲',1,'甲',undefined]]);
    }
});
test('生成中或酒馆另有保存正在进行时暂缓，模块不可用或删除导出时不自行调用存档接口',async()=>{
    const {writer,release,calls,core,ctx}=fixture(null);release();
    core.isChatSaving=true;assert.equal(await writer.write(yes),'busy');
    core.isChatSaving=false;core.isGenerating=()=>true;assert.equal(await writer.write(yes),'busy');
    core.isGenerating=()=>false;delete core.saveChat;
    assert.equal(await writer.write(yes),'unavailable');assert.deepEqual(calls,[]);
    const missing=chatWriter(()=>({...ctx,getCurrentChatId:()=>ctx.chatId}),async()=>{throw Error('not available')});
    assert.equal(await missing.write(yes),'unavailable');
});
test('关闭和自动保存同时触发时一个版本只写一次，换卡后不继续排队',async()=>{
    const ctx=host();let finish,calls=0;
    ctx.saveMetadata=()=>new Promise(ok=>{calls++;finish=ok});
    const app=session(()=>ctx,{clear(){}},()=>{});
    app.set('auto',false);await app.set('enabled',true);
    const first=app.flush(),again=app.flush();
    assert.equal(calls,1);await ctx.change('B');finish();await Promise.all([first,again]);
    await app.flush();assert.equal(calls,1);app.dispose();
});
