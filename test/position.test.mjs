import {test} from 'node:test';
import assert from 'node:assert/strict';
import {session, KEY} from '../session.js';
import {detect} from '../locate.js';
import {createProvider} from '../provider.js';
import {host} from './host.js';

const A={name:'上海站',type:'station',lat:31.24,lon:121.45};
const B={name:'上海南站',type:'station',lat:31.15,lon:121.44};
const C={name:'杭州东站',type:'station',lat:30.29,lon:120.21};
const points=[{kind:'医疗',name:'仁安医院',lat:31.2402,lon:A.lon},{kind:'医疗',name:'北口药房',lat:31.2413,lon:A.lon},
    {kind:'餐饮',name:'南街面馆',lat:31.241,lon:A.lon}];
const tick=()=>new Promise(r=>setTimeout(r,0));
function setup(provider={}) {
    let view;
    const ctx=host();
    const app=session(()=>ctx,{clear(){},nearby:async()=>points,search:async q=>[A,B,C].filter(p=>p.name===q),...provider},m=>{view=m});
    return {ctx,app,state:()=>view};
}
test('区分双方、到达与后续计划，并读取独立位置标签',()=>{
    for (const mes of ['你到了上海南站，我还在家里。','去年旅游的时候，我到了上海南站。','我在搜索上海南站。','如果明天有空，我到了上海南站就打电话。','我在去上海南站的路上。']) assert.equal(detect({mes,is_user:true}),'',mes);
    for(const mes of ['我到上海南站了。','我在上海南站下车，准备吃饭。','我已经抵达上海南站，明天再走。','我刚从上海南站出来。'])assert.equal(detect({mes,is_user:true}),B.name,mes);
    assert.equal(detect({mes:'<think><location>上海站</location></think><location>上海南站</location>',is_user:false}),B.name);
    assert.equal(detect({mes:'<think><location>上海站</location>',is_user:false}),'');
});
test('等待查询时隐藏旧地址，重复事件不再查询，切卡后忽略迟到响应',async()=>{
    let calls=0, resolve;
    const {ctx,app}=setup({search:()=>{calls++;return new Promise(r=>{resolve=r})}});
    await app.set('enabled',true);await app.setPoint(A);
    await ctx.add('你抵达了上海南站。');
    await ctx.eventSource.emit('MESSAGE_UPDATED',0);
    assert.equal(calls,1);assert.equal(ctx.prompt,'');
    await ctx.change('B');resolve([B]);await tick();assert.equal(ctx.prompt,'');
    await ctx.change('A');assert.equal(ctx.prompt,'');
    app.keepPrevious();assert.match(ctx.prompt,/地图参照：上海站/);
    assert.match(ctx.prompt,/正文场景：上海南站/);assert.doesNotMatch(ctx.prompt,/当前位置：上海南站/);
});
test('跨城待确认可撤回，单独搜索不影响背景',async()=>{
    const {ctx,app,state}=setup();
    await app.set('enabled',true);await app.setPoint(A);
    await app.search(C.name);assert.match(ctx.prompt,/上海站/);
    await ctx.add('我到杭州东站了。',true);assert.equal(ctx.prompt,'');assert.equal(state().awaiting,C.name);
    await ctx.add('<location>上海站</location>',false);
    assert.equal(ctx.prompt,'');assert.equal(state().awaiting,C.name);
    app.dismiss();assert.equal(ctx.prompt,'');app.keepPrevious();assert.match(ctx.prompt,/上海站/);
});
test('自动定位失败保留上次标记，不向模型谎报旧址',async()=>{
    const {ctx,app,state}=setup({search:async()=>{throw Error('网络不可用')}});
    await app.set('enabled',true);await app.setPoint(A);
    await ctx.add('我到上海南站了。',true);
    assert.equal(ctx.prompt,'');assert.equal(state().point.name,A.name);assert.match(state().status,/网络/);
});
test('手动锁定与重抽、切卡、重载、清空相互独立',async()=>{
    const {ctx,app,state}=setup();
    await app.set('enabled',true);await app.setPoint(A);await ctx.add('我停在门前。',true);
    app.set('locked',true);await app.setPoint(B);
    ctx.chat[0].swipe_id=1;await ctx.eventSource.emit('MESSAGE_SWIPED',0);
    assert.match(ctx.prompt,/上海南站/);
    await ctx.change('B');assert.equal(ctx.prompt,'');
    await ctx.change('A');ctx.chatMetadata=structuredClone(ctx.chatMetadata);await ctx.eventSource.emit('CHAT_CHANGED');
    assert.equal(state().locked,true);assert.match(ctx.prompt,/上海南站/);
    app.clear();assert.equal(ctx.prompt,'');assert.equal(ctx.chatMetadata[KEY].pin,null);
});
test('最新玩家意图优先，按药房和餐馆区分，忽略否定项',async()=>{
    const {ctx,app,state}=setup();
    await app.set('enabled',true);await app.setPoint(A);app.set('count',1);
    await ctx.add('我要买药。',true);assert.equal(state().selected[0].name,'北口药房');
    await ctx.add('附近也有医院。');await ctx.add('我现在饿了，先吃饭。',true);
    assert.equal(state().selected[0].kind,'餐饮');
    app.set('count',6);await ctx.add('不需要买药，我要吃饭。',true);
    assert.deepEqual(state().selected.map(p=>p.kind),['餐饮']);
});
test('普通正文可带随身动作，按玩家和叙述者的视角识别实际到达',()=>{
    for(const mes of ['列车停稳，我背着包踏进了上海南站。','我刚下车，拖着行李走进上海南站。','我背着包踏入了上海南站。']){
        assert.equal(detect({mes,is_user:true}),B.name,mes);
    }
    assert.equal(detect({mes:'你拖着行李箱走进了上海南站。',is_user:false}),B.name);
    for(const mes of ['我明天才会踏进上海南站。','我想起了上次走进上海南站。','你背着包踏进了上海南站。','我在去上海南站的路上。','我走进了车站。','我看见她走进上海南站。']){
        assert.equal(detect({mes,is_user:true}),'',mes);
    }
});
test('正文识别和周边查询只访问地图服务，不发送剧情全文或要求新增标签',async t=>{
    const calls=[];
    t.mock.method(globalThis,'fetch',async (url,options)=>{
        const parsed=new URL(url);
        calls.push([parsed.origin,parsed.pathname,parsed.searchParams.get('q'),options?.method ?? 'GET',options?.body]);
        const station=parsed.pathname==='/api/';
        return Response.json({features:[{geometry:{coordinates:[B.lon,B.lat+(station?0:0.001)]},
            properties:{name:station?B.name:'南街面馆',osm_key:station?'railway':'amenity',osm_value:station?'station':'restaurant'}}]});
    });
    const {ctx,app,state}=setup(createProvider());
    ctx.chatMetadata[KEY]={enabled:true,assist:true};
    await ctx.eventSource.emit('CHAT_CHANGED');
    await ctx.add('列车停稳，我背着包踏进了上海南站。',true);
    assert.equal(state().source,'剧情');
    assert.match(ctx.prompt,/上海南站/);
    assert.match(ctx.prompt,/南街面馆/);
    assert.doesNotMatch(ctx.prompt,/location|踏进/);
    await ctx.add('我明天打算去杭州东站。',true);
    await ctx.add('你钻出了那条长长的隧道。');
    assert.deepEqual(calls,[
        ['https://photon.komoot.io','/api/',B.name,'GET',undefined],
        ['https://photon.komoot.io','/reverse',null,'GET',undefined],
    ]);
    app.dispose();
});
