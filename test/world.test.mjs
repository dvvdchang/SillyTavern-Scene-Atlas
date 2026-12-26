import {test} from 'node:test';
import assert from 'node:assert/strict';
import {worldData, mapOffset, nearbyWorld, knownPlaces, worldSummary, worldMatches} from '../world.js';
import {routeFor, travelLog, durationText} from '../journey.js';
import {host} from './host.js';
import {KEY,session} from '../session.js';

const seed={
    id:'world-north', name:'北岸诸国', width:1600, height:800, widthKm:200,
    places:[
        {id:'bay', name:'潮生港', x:0.1, y:0.5, kind:'港口', aliases:['老港'],note:'向南是浅海'},
        {id:'ford',name:'白石渡',x:0.3,y:0.5,kind:'渡口'},
        {id:'tower',name:'无灯塔',x:0.3,y:0.2,hidden:true,kind:'遗迹',note:'失落的钟'},
        {id:'pass',name:'霜门关',x:0.7,y:0.4,kind:'城镇'},
        {id:'temple',name:'山寺',x:0.9,y:0.7,kind:'地标'},
    ],
    routes:[
        {from:'bay',to:'ford',mode:'乘船',km:54},
        {from:'ford',to:'pass',mode:'骑马',km:95},
    ],
};
const world=()=>worldData(structuredClone(seed));
const settle=()=>new Promise(resolve=>setTimeout(resolve,5));
test('自定义图坐标以左上为原点，纵向按实际宽高换算，不默认公里',()=>{
    const w=world(), [a,b,c]=w.places;
    assert.equal(mapOffset(w,a,b).direction,'东');
    assert.equal(mapOffset(w,b,c).direction,'北');
    assert.equal(mapOffset(w,a,b).distance,40000);
    assert.equal(mapOffset(w,b,c).distance,30000);
    w.widthKm=null;
    assert.equal(mapOffset(w,b,c).distance,null);
    assert.equal(mapOffset(w,b,c).display,'图宽15%');
    assert.deepEqual(worldMatches(w,'老港').map(p=>p.id),['bay']);
});
test('导入拒绝无效坐标、编号冲突、悬空线路、过大比例和异常名称',()=>{
    for(const edit of [d=>d.places[0].x=2,d=>d.places[0].y=null,d=>d.widthKm=-1,d=>d.widthKm=Infinity,
        d=>d.places[1].id='bay',d=>d.routes[0].to='missing',d=>d.routes[0].km=0,d=>d.places[0].name='{{user}}',
        d=>d.places[0].id='__proto__',d=>d.places[0].note='<script>test</script>',d=>d.places=Array(501).fill(d.places[0])]){
        const data=structuredClone(seed);edit(data);assert.throws(()=>worldData(data));
    }
});
test('探索遮罩、隐藏地点和地图背景共用已发现的范围，摘要不越界',()=>{
    const w=world(), [a,b,c]=w.places;
    const found=knownPlaces(w,[a],true,0.21);
    assert.deepEqual(found.map(p=>p.id),['bay','ford']);
    assert.ok(!knownPlaces(w,[a],false,0.21).includes(c));
    assert.ok(knownPlaces(w,[a,b],true,0.21).includes(c));
    const selected=nearbyWorld(w,a,found,1,6,'');
    const context=worldSummary(w,a,selected,120,true);
    assert.ok(context.length<=120);
    assert.match(context,/潮生港/);assert.match(context,/白石渡/);
    assert.doesNotMatch(context,/失落|无灯塔|霜门关/);
    assert.doesNotMatch(worldSummary(w,a,selected,120,false),/浅海/);
});
test('双向线路按最短已知路程选中转，未探索的中转地不泄露，直线估算单列',()=>{
    const w=world(),[a,b,,d]=w.places;
    w.routes.push({from:'bay',to:'pass',mode:'步行',km:180});
    const line=routeFor(w,d,a,'步行',null,w.places);
    assert.equal(line.km,149);assert.equal(line.legs.length,2);assert.equal(line.legs[0].mode,'骑马');
    assert.equal(line.legs[0].to.id,b.id);assert.equal(line.authored,true);
    const limited=routeFor(w,a,d,'步行',null,[a,d]);
    assert.equal(limited.km,180);assert.doesNotMatch(JSON.stringify(limited),/白石渡/);
    const direct=routeFor({...w,routes:[]},a,b,'步行',5,w.places);
    assert.equal(direct.km,40);assert.equal(direct.hours,8);assert.equal(direct.authored,false);
    assert.equal(durationText(1.5),'1小时30分');
    assert.equal(routeFor({...w,widthKm:null,routes:[]},a,d,'骑马',null,w.places).hours,null);
});
test('足迹去掉重复刷新，保留回访，行程计划不会被计入到访',()=>{
    const w=world(),[a,b]=w.places;
    const stats=travelLog([{point:a},{point:a},{point:b},{point:a},{plan:{to:b}}],w);
    assert.equal(stats.stops.length,3);assert.equal(stats.unique,2);assert.equal(stats.km,80);
});

const realA={name:'上海虹桥站',lat:31.196,lon:121.316,type:'train_station'};
const realB={name:'上海南站',lat:31.15,lon:121.44,type:'train_station'};
function lab(fetchWorld=async id=>id===seed.id?world():undefined) {
    const ctx=host();let view;const http=[];
    const provider={clear(){},async search(name){http.push(name);return[]},async nearby(p){http.push(p.name);return[]},async environment(){http.push('env');return {lines:[]}}};
    const app=session(()=>ctx,provider,data=>{view=data;},{get:fetchWorld});
    const reload=async()=>{ctx.chatMetadata=structuredClone(ctx.chatMetadata);await ctx.eventSource.emit('CHAT_CHANGED');await settle()};
    return {app,ctx,http,read:()=>view,reload};
}
test('绑定自定义图可在未启用在线地图时完成，别名、地点、附近、未知地名均不联网',async()=>{
    const {app,ctx,http,read,reload}=lab();
    await ctx.add('我到了上海虹桥站。',true);
    app.useWorld({...world(),image:'image-only-for-library'});assert.ok(read().enabled);
    assert.equal(ctx.prompt,'');await ctx.add('我已经到老港了。',true);
    assert.equal(read().point.name,'潮生港');assert.match(ctx.prompt,/白石渡/);
    assert.ok(!JSON.stringify(ctx.chatMetadata).includes('image-only-for-library'));
    assert.equal(app.addAlias('家'),'');
    await ctx.add('我到了白石渡。',true);
    assert.equal(read().point.id,'ford');await ctx.add('我回家了。',true);assert.equal(read().point.id,'bay');
    await reload();assert.equal(read().world.id,seed.id);assert.equal(read().point.id,'bay');
    await app.search('不存在的城');assert.equal(read().results.length,0);
    await ctx.add('我抵达了未知城。',true);assert.equal(read().awaiting,'未知城');assert.equal(ctx.prompt,'');
    assert.deepEqual(http,[]);
});
test('同图分聊天探索，重载、切图和切回现实各自恢复，不继承别名和旅程',async()=>{
    const {app,ctx,http,read,reload}=lab();const w=world();
    await app.set('enabled',true);await app.setPoint(realA);app.addAlias('家');
    app.useWorld(w);await app.setPoint(w.places[0]);app.set('fog',true);
    await ctx.add('我到白石渡了。',true);assert.equal(read().journey.unique,2);
    assert.equal(read().aliases.length,0);await reload();assert.equal(read().journey.unique,2);
    await ctx.change('B');assert.equal(ctx.prompt,'');app.useWorld(w);assert.equal(read().journey.unique,0);
    await app.setPoint(w.places[3]);await ctx.change('A');await settle();
    assert.equal(read().point.id,'ford');assert.equal(read().journey.unique,2);assert.ok(read().fog);
    app.useWorld(null);assert.equal(read().point.name,realA.name);assert.equal(read().aliases.length,1);
    app.useWorld(w);assert.equal(read().point.id,'ford');assert.deepEqual(http,[realA.name,'env']);
});
test('规划不传送，出发后旧周边暂停，明确到达完成，删除消息回退到原行程',async()=>{
    const {app,ctx,read,reload,http}=lab();const w=world();app.useWorld(w);
    await app.setPoint(w.places[0]);const original=ctx.prompt;
    app.plan(w.places[3]);assert.equal(ctx.prompt,original);assert.equal(read().route.legs.length,2);
    app.depart();assert.equal(ctx.prompt,'');assert.equal(read().awaiting,'途中');assert.equal(read().journey.stops.length,1);
    await reload();assert.equal(read().awaiting,'途中');
    await ctx.add('我还没到霜门关。',true);assert.equal(ctx.prompt,'');
    await ctx.add('我刚刚抵达了霜门关。',true);assert.match(ctx.prompt,/当前位置：霜门关/);
    assert.equal(read().route,null);assert.equal(read().journey.unique,2);
    ctx.chat.pop();await ctx.eventSource.emit('MESSAGE_DELETED');
    assert.equal(read().awaiting,'途中');assert.equal(read().journey.unique,1);
    app.cancelPlan();assert.equal(read().route,null);assert.match(ctx.prompt,/当前位置：潮生港/);
    assert.deepEqual(http,[]);
});
test('同一消息下手动多次选点可记录回访，刷新不重复，现实图同样能规划和手动抵达',async()=>{
    const {app,read,ctx}=lab();await app.set('enabled',true);await app.setPoint(realA);
    app.plan(realB,'驾车',50);assert.ok(read().route.hours>0);assert.match(ctx.prompt,/上海虹桥站/);
    app.depart();assert.equal(ctx.prompt,'');await app.arrive();assert.equal(read().point.name,realB.name);
    await app.refresh();assert.equal(read().journey.stops.length,2);await app.setPoint(realA);
    assert.equal(read().journey.stops.length,3);assert.equal(read().journey.unique,2);
    app.clear();assert.equal(read().journey.unique,0);assert.equal(read().route,null);
});
test('未探索地点不通过搜索、模型或路径暴露，回退后恢复未发现状态',async()=>{
    const {app,ctx,read,http}=lab();const w=world();app.useWorld(w);app.set('fog',true);app.set('range',1);
    await app.setPoint(w.places[0]);await app.search('无灯塔');assert.equal(read().results.length,0);
    assert.ok(!read().visible.some(p=>p.id==='tower'));assert.doesNotMatch(ctx.prompt,/无灯塔|霜门关|失落/);
    await ctx.add('我到了无灯塔。',true);assert.equal(read().point.id,'tower');assert.match(ctx.prompt,/失落的钟/);
    ctx.chat[0]={is_user:true,mes:'我还在潮生港。',swipe_id:1};await ctx.eventSource.emit('MESSAGE_SWIPED',0);
    assert.ok(!read().visible.some(p=>p.id==='tower'));assert.doesNotMatch(ctx.prompt,/失落/);
    assert.deepEqual(http,[]);
});
test('缺包或切换时失效的读取不回落到在线地图，不跨聊天复用',async()=>{
    let resolve;
    const {app,ctx,http,read}=lab(()=>new Promise(r=>{resolve=r}));
    app.useWorld(world());await app.setPoint(world().places[0]);await ctx.eventSource.emit('CHAT_CHANGED');
    assert.equal(ctx.prompt,'');await ctx.change('B');resolve(world());await settle();
    assert.equal(read().local,false);assert.equal(ctx.prompt,'');
    await ctx.change('A');resolve(undefined);await settle();assert.equal(read().missing,true);
    await ctx.add('我已抵达上海南站。',true);assert.deepEqual(http,[]);assert.equal(ctx.prompt,'');
});

test('初次绑定时识别已知地名，线上旧地名与后续计划均不触发虚构地点',async()=>{
    const {app,ctx,read,http}=lab();const w=world();
    await ctx.add('你抵达了潮生港。明天去霜门关。');
    app.useWorld(w);assert.equal(read().point?.id,'bay');
    await ctx.change('B');await ctx.add('你已经到了上海虹桥站。');
    app.useWorld(w);assert.equal(read().awaiting,'');assert.equal(read().point,undefined);assert.deepEqual(http,[]);
});
test('可选行程提示遵守预算和在途状态，默认不发计划，抵达后清理',async()=>{
    const {app,ctx,read,http}=lab();const w=world();
    app.useWorld(w);await app.setPoint(w.places[0]);app.plan(w.places[3]);
    assert.doesNotMatch(ctx.prompt,/行旅计划|行旅途中/);
    app.set('sendTrip',true);assert.match(ctx.prompt,/行旅计划.*未出发/);
    assert.match(ctx.prompt,/白石渡.*霜门关/);assert.match(ctx.prompt,/149公里/);
    app.set('budget',120);assert.ok(ctx.prompt.length<=120);assert.match(ctx.prompt,/当前位置：潮生港/);
    app.depart();assert.equal(read().awaiting,'途中');assert.match(ctx.prompt,/行旅途中.*尚未抵达/);
    assert.ok(ctx.prompt.length<=120);assert.doesNotMatch(ctx.prompt,/当前位置|浅海|港口|雁回岭/);
    app.set('sendTrip',false);assert.equal(ctx.prompt,'');app.set('sendTrip',true);
    await app.arrive();assert.match(ctx.prompt,/当前位置：霜门关/);assert.doesNotMatch(ctx.prompt,/行旅计划|行旅途中/);
    assert.deepEqual(http,[]);
});
test('计划目标和当前地点不一致时，避免迷雾改变途中状态或泄露未发现终点',async()=>{
    const {app,ctx,read}=lab();const w=world();
    app.useWorld(w);await app.setPoint(w.places[0]);app.plan(w.places[3]);app.depart();
    app.set('fog',true);
    assert.equal(read().awaiting,'途中');assert.equal(ctx.prompt,'');
    app.cancelPlan();assert.match(ctx.prompt,/当前位置：潮生港/);
});
test('导出资料含地图不含存档，损坏值、远程链接和未知版本不会导入',async()=>{
    const {parsePackage,packageText}=await import('../world-store.js');
    const w={...world(),image:'data:image/png;base64,iVBORw0KGgo=',chat:'私聊',log:['行程']};
    const s=packageText(w);assert.doesNotMatch(s,/私聊|行程/);const v=parsePackage(s);
    assert.equal(v.fields.places.length,5);assert.equal(v.fields.widthKm,200);
    for(const value of ['{}','{broken',s.replace('"version":1','"version":2'),s.replace(w.image,'https://not-a-map.invalid/map.png'),s.replace('image/png','image/webp')])assert.throws(()=>parsePackage(value));
});

test('面板关闭主动保存编辑过的进度，不在未改动、换卡或已卸载后误写',async()=>{
    const {app,ctx}=lab();const calls=[];
    ctx.saveMetadata=async()=>calls.push([ctx.chatId,ctx.chatMetadata[KEY]?.atlas?.active]);
    await app.flush();assert.equal(calls.length,0);
    app.useWorld(world());await app.setPoint(world().places[0]);app.set('fog',true);
    await app.flush();await app.flush();assert.deepEqual(calls,[['A',seed.id]]);
    app.set('range',1);await ctx.change('B');await app.flush();assert.equal(calls.length,1);
    app.useWorld(world());app.dispose();await app.flush();assert.equal(calls.length,1);
});

test('群聊换说话人仍是同一段行程，不重新异步加载自定义图',async()=>{
    const {app,ctx,read}=lab(()=>new Promise(()=>{}));
    ctx.groupId='group1';ctx.characterId=undefined;ctx.chatId='sailing';
    await ctx.eventSource.emit('CHAT_CHANGED');
    app.useWorld(world());await app.setPoint(world().places[0]);app.set('marker',true);
    ctx.characterId=2;await ctx.eventSource.emit('GENERATION_AFTER_COMMANDS','normal',{},false);
    assert.match(ctx.prompt,/潮生港/);assert.equal(read().loading,false);
    const request={chat:[{role:'user',content:'继续'}]};
    await ctx.eventSource.emit('CHAT_COMPLETION_PROMPT_READY',request);
    assert.equal(request.chat.filter(row=>row.content.includes('【行迹·位置记录】')).length,1);
    await ctx.add('你到了白石渡。\n<SceneLocation>白石渡</SceneLocation>');await settle();
    ctx.characterId=3;await ctx.eventSource.emit('GENERATION_AFTER_COMMANDS','normal',{},false);
    assert.match(ctx.prompt,/当前位置：白石渡/);assert.equal(read().journey.unique,2);
});
test('主动从自定义地图切回未启用的现实档案，不拿旧消息里的虚构地名自动查网',async()=>{
    const {app,ctx,http,read}=lab();app.useWorld(world());
    await ctx.add('我抵达了霜门关。',true);app.useWorld(null);await app.set('enabled',true);
    assert.deepEqual(http,[]);assert.equal(read().point,undefined);
    await ctx.add('我已经到了上海虹桥站。',true);assert.deepEqual(http,['上海虹桥站']);
});

test('只有出发并抵达的行程写入足迹，保存当时的交通方式与估算，编辑地图不会改写旧估算',async()=>{
    const {app,read}=lab();const w=world();
    app.useWorld(w);await app.setPoint(w.places[0]);
    for(const speed of [4,5,6,7]) app.plan(w.places[3],'步行',speed,true);
    assert.equal(read().log.filter(v=>v.plan).length,1);
    app.plan(w.places[3]);app.depart();await app.arrive();
    const trip=read().journey.stops.at(-1).travel;
    assert.equal(trip.km,149);assert.equal(trip.modes,'乘船、骑马');assert.ok(trip.authored);
    app.useWorld({...w,routes:[]});assert.deepEqual(read().journey.stops.at(-1).travel,trip);
    app.plan(w.places[1]);app.cancelPlan();await app.setPoint(w.places[1]);
    assert.ok(!read().journey.stops.at(-1).travel);
});
test('聊天切换与卸载时取消迟到的在线响应，自定义图无混入的经纬度、旧位置或图块请求',async()=>{
    let release;
    const ctx=host(),attempts=[];let v;
    const app=session(()=>ctx,{
        clear(){},search:q=>{attempts.push(q);return new Promise(r=>{release=r})},
        nearby:p=>{attempts.push(p.name);return []},
    },next=>{v=next});
    await app.set('enabled',true);
    const pending=ctx.add('我已经抵达上海南站。',true);
    app.useWorld(world());await app.setPoint(world().places[0]);
    release([realB]);await pending;
    assert.deepEqual(attempts,['上海南站']);assert.equal(v.point.id,'bay');
    assert.ok(!Object.hasOwn(v.point,'lat'));assert.match(ctx.prompt,/潮生港/);assert.doesNotMatch(ctx.prompt,/上海/);
    app.dispose();assert.equal(ctx.prompt,'');assert.equal(ctx.listenerCount(),0);
});

test('迷雾开启时收回旧搜索，普通地点说明也不可直接说出未发现的地点和别名',async()=>{
    const {app,ctx,read}=lab();const w=world();
    w.places[0].note='向北到无灯塔，转向隘口，再去霜门关。';w.places[3].aliases=['隘口'];
    app.useWorld(w);await app.setPoint(w.places[0]);await app.search('霜门关');
    assert.equal(read().results.length,1);
    assert.doesNotMatch(ctx.prompt,/无灯塔/);
    app.set('fog',true);
    assert.equal(read().results.length,0);
    assert.doesNotMatch(ctx.prompt,/无灯塔|隘口|霜门关/);
    assert.doesNotMatch(read().point.note,/无灯塔|隘口|霜门关/);
    assert.match(w.places[0].note,/无灯塔/);
    await app.setPoint(w.places[3]);await app.setPoint(w.places[0]);
    assert.match(ctx.prompt,/霜门关/);
});
test('缩短预算时不能把未出发的目标写成当前地点，超长说明和路线仍在预算内',async()=>{
    const {app,ctx}=lab(),w=world();
    w.places[0].name='甲'.repeat(30);w.places[3].name='乙'.repeat(30);w.name='长'.repeat(32);
    w.places[0].note='港'.repeat(100);
    app.useWorld(w);await app.setPoint(w.places[0]);app.plan(w.places[3]);
    app.set('sendTrip',true);app.set('budget',120);
    assert.ok(ctx.prompt.length<=120);assert.match(ctx.prompt,/当前位置：甲/);assert.match(ctx.prompt,/未出发/);
    app.depart();assert.ok(ctx.prompt.length<=120);assert.match(ctx.prompt,/尚未抵达/);assert.doesNotMatch(ctx.prompt,/当前位置/);
});

test('切卡后图库尚在读取时立即发言，读取完成后处理当前消息，过期请求不能迁移另一张卡',async()=>{
    let finish;
    const {app,ctx,read}=lab(()=>new Promise(resolve=>{finish=resolve}));
    app.useWorld(world());await app.setPoint(world().places[0]);
    await ctx.eventSource.emit('CHAT_CHANGED');
    const sent=ctx.add('我到霜门关了。',true);
    finish(world());await sent;await settle();
    assert.equal(read().point.id,'pass');assert.match(ctx.prompt,/当前位置：霜门关/);
    await ctx.eventSource.emit('CHAT_CHANGED');
    const late=ctx.add('我到了白石渡。',true);await ctx.change('C');finish(world());await late;
    assert.equal(ctx.prompt,'');assert.equal(read().point,undefined);
});
