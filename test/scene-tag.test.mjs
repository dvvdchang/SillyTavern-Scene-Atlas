import {test} from 'node:test';
import assert from 'node:assert/strict';
import {host} from './host.js';
import {KEY, session} from '../session.js';
import {readSceneTag,hideSceneTag,TAG_RULE,prepareScenePrompt} from '../scene-tag.js';
import {detect,sceneResult} from '../locate.js';

const text='你从上海虹桥站出来，经过人民广场，最后抵达上海南站。朋友说，明天再去杭州东站。';
const tag=name=>'\n<SceneLocation>'+name+'</SceneLocation>';
const sample=text+tag('上海南站');
const next=()=>new Promise(r=>setTimeout(r,0));
function fixture(ctx=host()){
    const requests=[];
    let view;
    const api={
        async search(q){requests.push(q);return [{name:q,lat:31,lon:121,type:'station'}]},
        async nearby(){return [{name:'车站面馆',lat:31.001,lon:121,kind:'餐饮'}]},
        clear(){},
    };
    const app=session(()=>ctx,api,state=>{view=state});
    const generate=async (type='normal',dryRun=false)=>{
        const data={chat:[{role:'user',content:'继续'}],dryRun};
        await ctx.eventSource.emit('GENERATION_AFTER_COMMANDS',type,{},dryRun);
        await ctx.eventSource.emit('CHAT_COMPLETION_PROMPT_READY',data);
        return data.chat.filter(m=>m.content===TAG_RULE).length;
    };
    return {app,ctx,requests,generate,view:()=>view};
}

test('默认关闭，独立开关仅影响启用自动跟随的正常聊天生成',async()=>{
    const {app,ctx,generate}=fixture();
    await app.set('enabled',true);
    assert.equal(await generate(),0);
    app.set('marker',true);
    for(const t of ['normal','regenerate','swipe','continue'])assert.equal(await generate(t),1);
    for(const t of ['quiet','impersonate'])assert.equal(await generate(t),0);
    assert.equal(await generate('normal',true),0);
    app.set('auto',false);assert.equal(await generate(),0);
    app.set('auto',true);await app.setPoint({name:'上海南站',lat:31,lon:121});
    app.set('locked',true);assert.equal(await generate(),0);
    app.set('locked',false);assert.equal(await generate(),1);
    await ctx.change('B');assert.equal(await generate(),0);
    await ctx.change('A');assert.equal(await generate(),1);
    app.set('enabled',false);assert.equal(await generate(),0);
    app.dispose();assert.equal(ctx.listenerCount(),0);
});

test('多地名长回复优先终点，忽略出发地、计划及过时的位置栏',async()=>{
    const {app,ctx,requests,view}=fixture();
    await app.set('enabled',true);app.set('marker',true);
    await ctx.add('【当前位置：上海虹桥站】\n'+'雨一直下。'.repeat(1500)+sample);await next();
    assert.deepEqual(requests,['上海南站']);
    assert.equal(view().source,'回合标记');
    assert.match(ctx.prompt,/上海南站/);
    assert.doesNotMatch(ctx.prompt,/杭州东站|人民广场/);
    await ctx.add('你还记得上海虹桥站。'+tag('原地'));await next();
    assert.deepEqual(requests,['上海南站']);
    assert.match(ctx.prompt,/上海南站/);
    await ctx.add('你走出了上海南站，登上去杭州东站的列车。'+tag('途中'));await next();
    assert.equal(ctx.prompt,'');
    assert.equal(view().awaiting,'途中');
    assert.deepEqual(requests,['上海南站']);
    await ctx.add('你终于下车了。'+tag('杭州东站'));await next();
    assert.match(ctx.prompt,/杭州东站/);
    assert.deepEqual(requests,['上海南站','杭州东站']);
});

test('没有标记时能衔接同一句的出发、途经和最终抵达，不借用旁人的主语',()=>{
    assert.equal(detect({mes:text,is_user:false}),'上海南站');
    assert.equal(detect({mes:'你从上海虹桥站出来，经过人民广场，最后你抵达了上海南站。',is_user:false}),'上海南站');
    assert.notEqual(detect({mes:'你从上海虹桥站出来，朋友乘车离开，最后抵达了上海南站。',is_user:false}),'上海南站');
});

test('变量、锁定优先于标记，无标记回退正文，未知不查图',async()=>{
    const {app,ctx,requests}=fixture();
    await app.set('enabled',true);app.set('marker',true);
    ctx.chat.push({mes:sample,is_user:false,variables:[{stat_data:{玩家:{位置:'上海站'}}}]});
    await ctx.eventSource.emit('MESSAGE_RECEIVED',0);await next();
    app.set('locked',true);await ctx.add(sample);await next();
    assert.deepEqual(requests,['上海站']);
    app.set('locked',false);await ctx.add('你到了上海南站。');await next();
    assert.deepEqual(requests,['上海站','上海南站']);
    await ctx.add('你从上海站出来。'+tag('未知'));await next();
    assert.equal(ctx.prompt,'');
    assert.deepEqual(requests,['上海站','上海南站']);
});

test('只识别助手独立末行，忽略引文、举例、未闭合和不安全内容',()=>{
    for(const mes of ['示例 '+tag('上海站')+'\n正文','<think>'+tag('上海站'),'示例\n~~~'+tag('上海站'),'正文\n<SceneLocation>南京站', '示例\n\x60\x60\x60xml'+tag('上海站')]){
        assert.equal(readSceneTag({mes}),'');
    }
    assert.equal(readSceneTag({mes:sample,is_user:true}),'');
    assert.equal(readSceneTag({mes:sample,is_system:true}),'');
    assert.deepEqual(sceneResult({mes:text+tag('上海站、上海南站')}),{waiting:'未知'});
    assert.deepEqual(sceneResult({mes:text+tag('{{user}}')}),{waiting:'未知'});
    assert.equal(hideSceneTag(text+'\n<SceneLocation>上海南站</Scene',true),text);
    assert.equal(hideSceneTag(sample),text);
    assert.equal(hideSceneTag(text),text);
});

test('仅隐藏显示和发送副本，原文、重抽版本、用户文本与预填保留',async()=>{
    const {app,ctx,generate}=fixture();
    await app.set('enabled',true);app.set('marker',true);await generate();
    assert.equal(ctx.messageFormatter.render(sample),text);
    assert.equal(ctx.messageFormatter.render(sample,{isUser:true}),sample);
    const original=Object.freeze({role:'assistant',content:sample});
    const data={chat:[{role:'user',content:sample},original,{role:'assistant',content:'预填'}]};
    prepareScenePrompt(data,true);prepareScenePrompt(data,true);
    assert.equal(data.chat[0].content,sample);
    assert.equal(data.chat[1].content,text);
    assert.equal(original.content,sample);
    assert.equal(data.chat.at(-1).content,'预填');
    assert.equal(data.chat.filter(m=>m.content===TAG_RULE).length,1);
    await ctx.change('B');assert.equal(ctx.messageFormatter.render(sample),sample);
    app.dispose();
    const second=fixture(ctx);
    assert.equal(ctx.messageFormatter.count(),1);
    second.app.dispose();
});
test('关闭标记或宿主不支持时，不请求模型改变回复格式',async()=>{
    const ctx=host();delete ctx.messageFormatter;
    const {app,generate,view}=fixture(ctx);
    await app.set('enabled',true);app.set('marker',true);
    assert.equal(view().markerAvailable,false);
    assert.equal(await generate(),0);
    app.dispose();
});
