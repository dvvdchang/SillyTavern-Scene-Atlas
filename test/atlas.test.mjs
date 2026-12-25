import {test} from 'node:test';
import assert from 'node:assert/strict';
import { session, KEY } from '../session.js';
import { relative, selectNearby, summary, coordinates, label } from '../geo.js';
import { detect, rankMatches } from '../locate.js';
import { project, unproject } from '../map.js';
import { createProvider } from '../provider.js';
import { host } from './host.js';

const A = {name:'上海虹桥站',lat:31.196117,lon:121.31611,type:'station',area:'上海市'};
const B = {name:'上海南站',lat:31.15,lon:121.44,type:'station'};
const options = [
    {name:'梅园',lat:31.197,lon:A.lon,kind:'自然'},
    {name:'小店',lat:A.lat,lon:A.lon+0.0005,kind:'商店'},
    {name:'面馆',lat:A.lat,lon:A.lon-0.001,kind:'餐饮'},
    {name:'药店',lat:A.lat,lon:A.lon-0.002,kind:'医疗'},
];

test('区分玩家到达、目的地、回忆、否定和他人行动', () => {
    for (const mes of ['我想明天去东京','我想起了曾经去过的东京','她独自去了东京','我坐上了前往东京的列车',
        '他说：“我到了北京。”','我还没到上海虹桥站','你来到了这里','我从车站出来','你站在门口。','如果我到了东京站，会告诉你',
        '<think>我到了东京站。</think>你走在路上。','系统消息','我是北京人。','我准备出发前往北京站。']) assert.equal(detect({mes}), '',mes);
    for(const [mes,name] of [
        ['两小时后，我走出了东京站。','东京站'],['我们已经抵达上海虹桥站。','上海虹桥站'],
        ['我从上海虹桥站出来，想吃饭。','上海虹桥站'],['陈舟已经到了广州。','广州'],
        ['【当前位置：東京駅】','東京駅'],['当前位置：上海虹桥站\n天气：晴','上海虹桥站'],
        ['你站在北京南站门口。','北京南站'],
    ]) assert.equal(detect({mes},'陈舟'),name,mes);
    assert.equal(detect({mes:'你到了广州。',is_system:true}),'');
});

test('同名、模糊、跨城跳转都需要人工确认',()=>{
    assert.equal(rankMatches(A.name,[A]).auto.name,A.name);
    assert.equal(rankMatches(A.name,[A,{...B,name:A.name}]).auto,null);
    assert.equal(rankMatches('上海虹桥',[A]).auto,null);
    assert.equal(rankMatches(A.name,[A],{lat:11,lon:30}).auto,null);
    assert.equal(rankMatches('东京站',[{...A,name:'東京駅',type:'steps'}]).auto,null);
    assert.equal(rankMatches('东京站',[{...A,name:'東京'}]).auto.name,'东京站');
});

test('角色的第一人称、疑问和假设不触发玩家迁移',()=>{
    assert.equal(detect({mes:'我已经到达上海虹桥站。',is_user:false}),'');
    assert.equal(detect({mes:'你在东京站？',is_user:false}),'');
    assert.equal(detect({mes:'你在上海虹桥站。',is_user:false}),'上海虹桥站');
    assert.equal(detect({mes:'我在考虑去东京。',is_user:true}),'');
});
test('仅取当前回复版本的玩家位置，变量优先，手动模式不外发',async()=>{
    const {ctx,app,view,calls}=fixture();
    ctx.chat.push({is_user:false,mes:'你到了上海虹桥站。',swipe_id:1,variables:[
        {stat_data:{主角:{位置:A.name}}},{stat_data:{主角:{位置:[B.name,'备注']}}}
    ]});
    app.set('auto',false);
    await app.set('enabled',true);
    assert.deepEqual(calls,[]);
    app.set('auto',true);
    await app.scan();
    assert.equal(view().source,'变量');
    assert.equal(view().point.name,B.name);
    ctx.chatMetadata={...ctx.chatMetadata};
    ctx.chat[0].swipe_id=0;
    await app.scan();
    assert.equal(view().point.name,A.name);
});
test('聊天变量和消息切换独立，重建后未选聊天不生成请求',async()=>{
    const {ctx,app,view}=fixture();
    ctx.chatMetadata.variables={当前位置:A.name};
    await app.set('enabled',true);
    assert.equal(view().point.name,A.name);
    ctx.chatId=undefined;
    await ctx.eventSource.emit('CHAT_CHANGED');
    assert.equal(view().available,false);
    assert.equal(ctx.prompt,'');
});

test('投影往返、经度跨界、坐标格式与异常输入',()=>{
    for(const zoom of [2,12,19]) {
        const p = project(A,zoom), back = unproject(p.x,p.y,zoom);
        assert.ok(Math.abs(back.lat-A.lat)<1e-8 && Math.abs(back.lon-A.lon)<1e-8);
    }
    const rel = relative({lat:0,lon:179.999},{lat:0,lon:-179.999});
    assert.deepEqual(rel,{distance:222,direction:'东'});
    assert.equal(coordinates('91,20'),null);
    assert.deepEqual(coordinates('31.13， 120'),{lat:31.13,lon:120});
});

test('距离、类别、需求、重名去重与最多两条同类',()=>{
    const all = [...options,...options,...['一店','二店','三店'].map(name=>({...options[1],name}))];
    const result = selectNearby(A,all,500,8,'手臂受伤，急需买药');
    assert.equal(result[0].name,'药店');
    assert.equal(result[0].direction,'西');
    assert.equal(result.filter(p=>p.kind==='商店').length,2);
    assert.equal(new Set(result.map(p=>p.name)).size,result.length);
    assert.equal(selectNearby(A,all,500,1,'我饿了')[0].name,'面馆');
    assert.ok(selectNearby(A,all,80,10).every(p=>p.distance<=80));
});

test('背景上限、去除宏与不完整地点不输出',()=>{
    const places=selectNearby(A,options,500,6);
    const text=summary({...A,area:'{{user}} <img src=x>\n' + '长'.repeat(200)},places,120);
    assert.ok(text.length<=120);
    assert.ok(!/[{}<>]/.test(text));
    assert.equal(summary(null,places),'');
    assert.equal(label('  疾\n风  '),'疾 风');
    assert.ok(!summary(A,places).includes('121.316'));
});

test('同一查询复用缓存，不携带聊天正文或身份凭据',async()=>{
    let requests=0;
    const api = createProvider(async (url,init)=>{
        requests++;
        assert.equal(url.searchParams.get('q'),'東京');
        assert.equal(init.credentials,'omit');
        assert.equal(init.referrerPolicy,'no-referrer');
        return Response.json({features:[{properties:{name:'東京',osm_value:'station'},geometry:{coordinates:[139.76,35.68]}}]});
    });
    const signal = new AbortController().signal;
    assert.equal((await api.search('东京站',signal))[0].lat,35.68);
    await api.search('东京站',signal);
    assert.equal(requests,1);
});

function fixture(override={}) {
    const ctx=host();
    let view;
    const calls=[];
    const provider = {
        clear(){}, async search(q){ calls.push(q); return [A,B].filter(x=>x.name===q); },
        async nearby(p){ return p.name===A.name ? options : []; },
        ...override,
    };
    const app=session(()=>ctx,provider,m=>{view=m;});
    return {ctx,app,calls,view:()=>view};
}
test('只在开启的聊天发送地图背景，切卡和重载后恢复，卸载无监听器', async()=>{
    const {ctx,app,calls,view}=fixture();
    await ctx.add('我走出了上海虹桥站。',true);
    assert.deepEqual(calls,[]);
    assert.equal(ctx.prompt,'');
    await app.set('enabled',true);
    assert.deepEqual(calls,[A.name]);
    assert.equal(ctx.args[0],KEY);
    assert.deepEqual(ctx.args.slice(2),[1,1,false,0]);
    assert.match(ctx.prompt,/面馆/);
    assert.ok(!JSON.stringify(ctx.chatMetadata).includes('我走出了'));
    const history = structuredClone(ctx.chatMetadata);
    await ctx.change('B');
    assert.equal(ctx.prompt,'');
    assert.equal(view().enabled,false);
    await ctx.change('A');
    assert.match(ctx.prompt,/上海虹桥站/);
    ctx.chatMetadata=history;
    await ctx.eventSource.emit('CHAT_CHANGED');
    assert.match(ctx.prompt,/面馆/);
    app.set('enabled',false);
    assert.equal(ctx.prompt,'');
    app.dispose();
    assert.equal(ctx.listenerCount(),0);
});
test('手动位置、锁定、解锁、重抽、删消息回退、显式清空',async()=>{
    const {ctx,app,view,calls}=fixture();
    await app.set('enabled',true);
    await app.setPoint(A);
    app.set('locked',true);
    await ctx.add('我到了上海南站。',true);
    assert.equal(view().point.name,A.name);
    assert.deepEqual(calls,[]);
    app.set('locked',false);
    await app.scan();
    assert.equal(view().point.name,B.name);
    assert.doesNotMatch(ctx.prompt,/面馆/);
    const previous=ctx.chat[0];
    ctx.chat[0]={mes:'停在原地',swipe_id:1};
    await ctx.eventSource.emit('MESSAGE_SWIPED',0);
    assert.equal(view().point.name,A.name);
    ctx.chat[0]=previous;
    await ctx.eventSource.emit('MESSAGE_SWIPED',0);
    assert.equal(view().point.name,B.name);
    ctx.chat.pop();
    await ctx.eventSource.emit('MESSAGE_DELETED');
    assert.equal(view().point.name,A.name);
    app.clear();
    assert.equal(ctx.prompt,'');
});

test('切换聊天后迟到的结果不能回写',async()=>{
    let finish;
    const {app,ctx,view}=fixture({nearby:()=>new Promise(r=>{finish=r;})});
    await app.set('enabled',true);
    const p=app.setPoint(A);
    await ctx.change('B');
    finish(options);
    await p;
    assert.equal(ctx.prompt,'');
    assert.equal(ctx.chatMetadata[KEY],undefined);
    assert.equal(view().point,undefined);
});

test('并发查询只接受最后一次手动选择，网络失败清除旧周边',async()=>{
    let finish;
    const {app,ctx,view}=fixture({nearby:p=>p.name===A.name ? new Promise(r=>{finish=r;}) : Promise.reject(new Error('离线'))});
    await app.set('enabled',true);
    const p=app.setPoint(A);
    await app.setPoint(B);
    finish(options);
    await p;
    assert.equal(view().point.name,B.name);
    assert.equal(view().failed,true);
    assert.doesNotMatch(ctx.prompt,/面馆/);
    assert.match(view().status,/离线/);
});
test('地点不明确时保持现有位置，禁用后不写入新的背景',async()=>{
    const {ctx,app,view}=fixture({search:async()=>[A,{...B,name:A.name}]});
    await app.set('enabled',true);
    await app.setPoint(B);
    await ctx.add('我到了上海虹桥站。',true);
    assert.equal(view().point.name,B.name);
    assert.equal(view().results.length,2);
    app.set('enabled',false);
    await ctx.add('我到了上海虹桥站。',true);
    assert.equal(ctx.prompt,'');
});
