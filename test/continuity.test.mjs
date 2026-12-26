import { test } from 'node:test';
import assert from 'node:assert/strict';
import { host } from './host.js';
import { session, KEY } from '../session.js';
import { selectNearby } from '../geo.js';

const east = {name:'杭州东',city:'杭州市',type:'train_station',lat:30.29,lon:120.21};
const south = {name:'上海南站',city:'上海市',type:'station',lat:31.15,lon:121.44};
const at = (name,kind,dy,type)=>({name,kind,type,lat:east.lat+dy,lon:east.lon});
const shops = [
    at('候车书店','商店',0.0001,'books'),at('青石面馆','餐饮',0.0003,'restaurant'),
    at('维也纳国际酒店','住宿',0.001,'hotel'),at('惠民药房','医疗',0.0015,'pharmacy'),
    at('银杏面馆','餐饮',0.002,'restaurant'),at('老城医院','医疗',0.0022,'hospital'),
];
const reply = (text,place) => text+'\n<SceneLocation>'+place+'</SceneLocation>';
const settle = () => new Promise(resolve=>setTimeout(resolve,0));
async function open(overrides={},ctx=host()){
    const calls=[], nearby=[];let view;
    const api={
        async search(q) { calls.push(q); return [east,south].filter(p=>p.name===q||p.name+'站'===q); },
        async nearby(point){nearby.push(point.name);return point.name===east.name?shops:[]},
        async environment(){return {radius:500,lines:[{text:'附近铁路'}]}},
        clear(){}, ...overrides,
    };
    const app=session(()=>ctx,api,v=>{view=v});
    if (!view.enabled)await app.set('enabled',true);
    const reload=async()=>{ctx.chatMetadata=JSON.parse(JSON.stringify(ctx.chatMetadata));await ctx.eventSource.emit('CHAT_CHANGED')};
    return {ctx,app,calls,nearby,view:()=>view,reload};
}

test('未满足的需求、询问和拒绝要分开判断',()=>{
    const pick=mes=>selectNearby(east,shops,500,1,mes)[0]?.name;
    for(const msg of ['我还没找到酒店。','我想找酒店。','这附近有没有酒店？','我没订到酒店。','找不到住宿的地方。','没有住的地方。']){
        assert.equal(pick(msg),'维也纳国际酒店',msg);
    }
    for(const msg of ['我还没吃饭。','没吃早饭。','没找到面馆。','我没吃午饭，想吃面。'])assert.equal(pick(msg),'青石面馆',msg);
    for(const msg of ['我没找到药店。','有没有药房？','药还没买到。','我买药，不去医院。'])assert.equal(pick(msg),'惠民药房',msg);
    for(const msg of ['不需要住酒店','我不想找酒店了','不去酒店了','我不去药店了','我不饿了','不需要买药']){
        const skip=msg.includes('酒店')?'住宿':msg.includes('饿')?'餐饮':'医疗';
        assert.ok(!selectNearby(east,shops,500,9,msg).some(p=>p.kind===skip),msg);
    }
});
test('实测酒店问法对照：同一组周边，两种需求都能进入模型背景',async()=>{
    const {ctx,app}=await open();app.set('count',1);await app.setPoint(east);
    for(const start of ['我还没找到酒店。','我想找酒店。']){
        await ctx.add(start+'小岑能看看地图上有没有能住一晚的地方吗？只推荐当前地图背景里确实列出的一个地点。',true);
        assert.match(ctx.prompt,/维也纳国际酒店/);
        ctx.chat.pop();await ctx.eventSource.emit('MESSAGE_DELETED');
    }
    await ctx.add('我不想住酒店了，先去买药。',true);
    assert.doesNotMatch(ctx.prompt,/维也纳/);assert.match(ctx.prompt,/惠民药房/);
});
test('已确认车站的出站口与同站名称沿用坐标和周边，不把出口当成另一座站',async()=>{
    const {ctx,app,calls,nearby,view,reload}=await open();
    app.set('marker',true);await app.setPoint(east);
    await ctx.add(reply('你还在出站口。','杭州东站出站口'));await settle();
    assert.deepEqual(calls,[]);assert.deepEqual(nearby,['杭州东']);
    assert.equal(view().point.lat,east.lat);assert.equal(view().awaiting,'');
    assert.match(ctx.prompt,/出站口/);assert.match(ctx.prompt,/附近铁路/);assert.match(ctx.prompt,/维也纳国际酒店/);
    await reload();assert.match(ctx.prompt,/出站口/);
    await ctx.add('我还在杭州东站。',true);assert.deepEqual(calls,[]);
    await ctx.add('我到杭州东站北出口了。',true);assert.deepEqual(calls,[]);assert.match(ctx.prompt,/北出口/);
    await ctx.add('我到上海南站出站口了。',true);
    assert.deepEqual(calls,['上海南站']);assert.equal(ctx.prompt,'');assert.equal(view().results[0].name,'上海南站');
});
test('不能把城市、相似车站或虚构建筑强行并入同一站',async()=>{
    const {ctx,app,calls,view}=await open();
    await app.setPoint({...east,name:'杭州',type:'city'});
    await ctx.add('我到了杭州站出站口。',true);assert.deepEqual(calls,['杭州站']);
    await app.setPoint(east);
    await ctx.add('我到了杭州东站万象汇。',true);
    assert.equal(view().point.name,'杭州东');assert.ok(!ctx.prompt.includes('万象汇'));
});
test('待确认候选跟随聊天与回复版本，重载后无需请求，选定后不再出现',async()=>{
    const {ctx,app,calls,view,reload}=await open();
    await app.setPoint(south);await ctx.add('你已经抵达杭州东站。');await settle();
    assert.equal(view().results.length,1);
    await reload();assert.equal(view().results[0]?.name,east.name);assert.equal(ctx.prompt,'');
    await ctx.change('B');assert.equal(view().results.length,0);
    await ctx.change('A');assert.equal(view().results.length,1);
    const original=ctx.chat[0].mes;
    ctx.chat[0].swipe_id=1;ctx.chat[0].mes='你还在等车。';await ctx.eventSource.emit('MESSAGE_SWIPED',0);await settle();
    assert.equal(view().results.length,0);assert.equal(view().point.name,south.name);
    ctx.chat[0].swipe_id=0;ctx.chat[0].mes=original;await ctx.eventSource.emit('MESSAGE_SWIPED',0);await settle();
    assert.equal(view().results.length,1);assert.deepEqual(calls,['杭州东站']);
    await app.setPoint(view().results[0]);await reload();assert.equal(view().results.length,0);
    assert.equal(view().point.name,east.name);assert.deepEqual(calls,['杭州东站']);
});
test('手动浏览搜索不会污染待确认的剧情候选',async()=>{
    const {ctx,app,calls,view,reload}=await open();
    await app.setPoint(south);await ctx.add('我到了杭州东站。',true);
    await app.search('上海南站');assert.equal(view().results[0].name,'上海南站');
    await reload();assert.equal(view().results[0].name,'杭州东');assert.deepEqual(calls,['杭州东站','上海南站']);
    app.clear();await reload();assert.equal(view().results.length,0);assert.equal(ctx.prompt,'');
});
test('第二家按上一条回复推荐顺序选，不按距离重排，不把代称发给地名服务',async()=>{
    const {ctx,app,calls,view,reload}=await open();
    await app.setPoint(east);
    await ctx.add('小岑说：“先看银杏面馆，还有一家青石面馆。”');await settle();
    await reload();
    await ctx.add('我走进了第二家面馆。',true);
    assert.equal(view().point.name,'青石面馆');assert.deepEqual(calls,[]);
    ctx.chat.pop();await ctx.eventSource.emit('MESSAGE_DELETED');
    ctx.chat[0].mes='先看青石面馆，再看看银杏面馆。';ctx.chat[0].swipe_id=1;
    await ctx.eventSource.emit('MESSAGE_SWIPED',0);await settle();
    await ctx.add('我走进了第二家面馆。',true);
    assert.equal(view().point.name,'银杏面馆');assert.deepEqual(calls,[]);
});
test('历史地点、已知店名、无法确定的指代与计划分别处理',async()=>{
    const {ctx,app,calls,view}=await open();
    await app.setPoint(east);await ctx.add('我明天打算去第二家面馆。',true);
    assert.equal(view().point.name,'杭州东');assert.deepEqual(calls,[]);
    await ctx.add('我走进了青石面馆。',true);assert.equal(view().point.name,'青石面馆');
    await ctx.add('我回到了刚才那个车站。',true);assert.equal(view().point.name,'杭州东');
    assert.deepEqual(calls,[]);assert.equal(ctx.prompt.includes('维也纳'),true);
    await ctx.change('B');await app.set('enabled',true);
    await ctx.add('我走进了第二家面馆。',true);
    assert.deepEqual(calls,[]);assert.equal(view().point,undefined);assert.equal(ctx.prompt,'');
});
test('纯规则在途暂停背景，意图和他人乘车不动，已抵达才恢复',async()=>{
    const {ctx,app,calls,view}=await open();await app.setPoint(south);
    for(const mes of ['我还没上车。','我明天准备坐上去杭州东站的高铁。','她已经上了高铁。','我在车站等车。']){
        await ctx.add(mes,true);assert.equal(view().awaiting,'');assert.match(ctx.prompt,/上海南站/);
    }
    await ctx.add('我一直坐在开往苏州站的高铁上，列车还在行驶。',true);
    assert.equal(view().awaiting,'途中');assert.equal(ctx.prompt,'');assert.deepEqual(calls,[]);
    await ctx.add('我到了杭州东站。',true);
    assert.equal(view().awaiting,'杭州东站');assert.equal(view().results.length,1);
});

test('前后改口听最后一句，不把医院和药房混在一起',()=>{
    const all=msg=>selectNearby(east,shops,500,9,msg).map(p=>p.name);
    for(const msg of ['我想住酒店，算了不去酒店了。','我还没找到酒店，但我现在不想住旅馆了。']) {
        assert.ok(!all(msg).includes('维也纳国际酒店'),msg);
    }
    assert.equal(all('我不需要住酒店，等等，还是想找酒店。')[0],'维也纳国际酒店');
    for(const msg of ['我还没买到药。','买不到药。','我去买药，不去医院。','我不去医院，只想找药店。']) {
        assert.equal(all(msg)[0],'惠民药房',msg);
        if(msg.includes('不去医院')) assert.ok(!all(msg).includes('老城医院'),msg);
    }
    assert.equal(all('我不要药房，要医院。')[0],'老城医院');
    assert.ok(!all('我不要药房，要医院。').includes('惠民药房'));
});
test('候选可收起、恢复和清除。只留 8 个有限字段，旧存档仍可重查',async()=>{
    const many=Array.from({length:14},(_,i)=>({...east,name:'杭州东'+i,lat:30+i*0.001,extra:'不随候选保存'}));
    const {ctx,app,view,reload}=await open({search:async()=>many});
    await app.setPoint(south);await ctx.add('我到了杭州东站。',true);
    assert.equal(view().results.length,8);assert.ok(!JSON.stringify(ctx.chatMetadata).includes('不随候选保存'));
    app.dismiss();assert.equal(view().results.length,0);assert.ok(view().canRestore);
    app.restoreChoices();assert.equal(view().results.length,8);assert.ok(!view().canRestore);
    app.set('enabled',false);assert.equal(view().results.length,0);
    app.set('enabled',true);assert.equal(view().results.length,8);
    delete ctx.chatMetadata[KEY].trail.at(-1).choices;
    await reload();assert.equal(view().results.length,0);assert.equal(ctx.prompt,'');
    await app.scan();assert.equal(view().results.length,8);
    app.keepPrevious();await reload();assert.equal(view().results.length,0);assert.match(ctx.prompt,/上海南站/);
});
test('名称短于地名后缀时，用周边已有坐标。歧义、同名和推荐中隐藏的店名不猜',async()=>{
    const coffee=at('星巴克','餐饮',0.003,'cafe');
    const duplicate={...shops[1],lat:east.lat+0.0028};
    const {ctx,app,view,calls}=await open({nearby:async()=>[...shops,coffee,duplicate]});
    await app.setPoint(east);
    await ctx.add('我走进了星巴克。',true);assert.equal(view().point.name,'星巴克');
    await app.setPoint(east);await ctx.add('我走进了青石面馆。',true);
    assert.equal(ctx.prompt,'');assert.equal(view().results.length,2);app.keepPrevious();
    await ctx.add('<think>推荐银杏面馆。</think>看看青石面馆。');
    await ctx.add('我走进了第二家面馆。',true);
    assert.equal(ctx.prompt,'');assert.equal(view().awaiting,'第二家面馆');
    assert.equal(view().results.length,3);assert.deepEqual(calls,[]);
    app.keepPrevious();await ctx.add('我走进了第二人民医院。',true);
    assert.deepEqual(calls,['第二人民医院']);
});
test('在途和抵达在同一段按顺序处理，计划、引语、其他人和车站等候不触发途中',async()=>{
    const {ctx,app,view,calls}=await open();await app.setPoint(east);
    for(const msg of ['我还没上车。','她刚才说：“我已经上车了。”','我还在杭州东站等车。','我准备乘坐高铁。','我在车站看着列车。','我上车了吗？','我走进了第二家面馆之前还在等人。']){
        await ctx.add(msg,true);assert.equal(view().awaiting,'',msg);assert.equal(view().point.name,'杭州东',msg);
    }
    for(const msg of ['我已经坐上了开往南京南站的列车，还没到站。','我上车了。','我刚到杭州东站，随后登上了开往上海南站的列车。','我还在车上。','我在前往上海南站的路上。']){
        await ctx.add(msg,true);assert.equal(view().awaiting,'途中',msg);assert.equal(ctx.prompt,'');app.keepPrevious();
    }
    await ctx.add('我上车了，现在到了上海南站。',true);assert.equal(view().awaiting,'上海南站');
    assert.deepEqual(calls,['上海南站']);
});

test('正餐优先找餐厅。指定两家咖啡店时，前两条都可供模型比较',()=>{
    const food=[at('近处咖啡','餐饮',0.0001,'cafe'),at('商店','商店',0.0002,'shop'),
        at('麦当劳','餐饮',0.0004,'fast_food'),at('Tim Hortons','餐饮',0.0008,'cafe')];
    const pick=msg=>selectNearby(east,food,500,2,msg).map(p=>p.name);
    assert.equal(pick('我还没吃饭。')[0],'麦当劳');
    assert.equal(pick('我饿了。')[0],'麦当劳');
    assert.deepEqual(pick('我想喝咖啡，想看看附近的两家咖啡店。'),['近处咖啡','Tim Hortons']);
    assert.deepEqual(pick('我没喝咖啡，推荐2家咖啡店。'),['近处咖啡','Tim Hortons']);
    assert.deepEqual(pick('我想喝咖啡。'),['近处咖啡','商店']);
    assert.equal(selectNearby(east,food,500,1,'能推荐两家咖啡店吗？').length,1);
});
test('按明确的推荐编号定位，不能因为第一家没收录，就错选第三家',async()=>{
    const {ctx,app,view,calls}=await open();
    await app.setPoint(east);
    await ctx.add('附近有三家面馆。第一家是山林面馆，第二家是银杏面馆，第三家是青石面馆。');
    await ctx.add('我走进了第二家面馆。',true);
    assert.equal(view().point.name,'银杏面馆');
    await app.setPoint(east);
    await ctx.add('第一家是银杏面馆，第二家是山林面馆，第三家是青石面馆。');
    await ctx.add('我走进了第二家面馆。',true);
    assert.equal(view().awaiting,'第二家面馆');assert.equal(ctx.prompt,'');assert.deepEqual(calls,[]);
});
test('实际长回复出现相反顺序，优先明确编号，其次采用角色说全的推荐',async()=>{
    const coffee=[at('星巴克','餐饮',0.0008,'cafe'),at('Tim Hortons','餐饮',0.0009,'cafe')];
    const {ctx,app,view,calls}=await open({nearby:async()=>coffee});
    const scenes=[
        ['地图上有星巴克和 Tim Hortons。“按距离选。”她指着屏幕说，“远的那家是 Tim Hortons，近一点的是星巴克。”最后想起 Tim Hortons 附近还有药房。','星巴克'],
        ['星巴克和 Tim Hortons 很近。她说：“我刚才在 Tim Hortons 等过你。”','Tim Hortons'],
        ['“要不就按星巴克、Tim Hortons 的顺序？”她又改了主意。第一家是 Tim Hortons，第二家是星巴克。','星巴克'],
    ];
    for(const [msg,name] of scenes){
        await app.setPoint(east);await ctx.add(msg);await ctx.add('我走进了第二家咖啡店。',true);
        assert.equal(view().point.name,name,msg);
    }
    assert.deepEqual(calls,[]);
});

test('回复复述已解析的第二家，或认不出待确认站点时，不抹掉玩家先前的结果',async()=>{
    const {ctx,app,calls,view}=await open();app.set('marker',true);await app.setPoint(east);
    await ctx.add('我推荐青石面馆和银杏面馆。');
    await ctx.add('我走进了第二家面馆。',true);assert.equal(view().point.name,'银杏面馆');
    await ctx.add(reply('你坐下来。','第二家面馆'));await settle();
    assert.equal(view().awaiting,'');assert.match(ctx.prompt,/银杏面馆/);
    await ctx.add('我到了上海南站。',true);
    await ctx.add(reply('未看清站牌。','未知'));await settle();
    assert.equal(view().awaiting,'上海南站');assert.equal(view().results.length,1);
    assert.deepEqual(calls,['上海南站']);
});
test('老存档的杭州东、常见出口写法与站内短称都指向原站，不等于同名市区',async()=>{
    const {ctx,app,view,calls,nearby,reload}=await open();app.set('marker',true);
    await app.setPoint(east);delete ctx.chatMetadata[KEY].trail.at(-1).point.type;await reload();
    for (const [name,detail] of [['杭州东站（出站口）','出站口'],['杭州东站的北出口','北出口'],['杭州东站 · 南出口','南出口'],['杭州东站 西出口','西出口'],['候车厅','候车厅'],['出站口','出站口']]) {
        await ctx.add(reply('你等在站里。',name));await settle();
        assert.equal(view().point.name,'杭州东',name);assert.equal(view().point.detail,detail,name);assert.equal(view().awaiting,'',name);
    }
    assert.deepEqual(calls,[]);assert.deepEqual(nearby,['杭州东']);
    await app.setPoint({...east,name:'杭州',city:'杭州市',type:'city'});
    await ctx.add(reply('你停住。','出口'));await settle();
    assert.notEqual(view().point?.detail,'出口');assert.deepEqual(calls,[]);
});
test('按最新完成动作定位，不把前句没吃饭或明日计划当作本句未抵达',async()=>{
    const {ctx,app,view,calls}=await open();await app.setPoint(east);
    await ctx.add('我还没吃饭，不过我已经抵达上海南站了。',true);
    assert.equal(view().awaiting,'上海南站');app.keepPrevious();
    await ctx.add('我明天准备去苏州站，但我现在已经到了上海南站。',true);
    assert.equal(view().awaiting,'上海南站');app.keepPrevious();
    await ctx.add('假如明天能赶上这趟车，我已经到了苏州站。',true);
    assert.equal(view().awaiting,'');assert.deepEqual(calls,['上海南站','上海南站']);
});
test('同一到达事件在查图期间被复述，不重复请求或丢失待选结果', async()=>{
    const sent=[];let finish;
    const {ctx,app,view}=await open({search:async q=>{sent.push(q);return new Promise(resolve=>{finish=resolve})}});
    app.set('marker',true);await app.setPoint(south);
    const pending=ctx.add('我到杭州东站了。',true);
    await ctx.add(reply('你下了车。','杭州东站'));
    finish([east]);await settle();assert.deepEqual(sent,['杭州东站']);
    await pending;assert.equal(view().results.length,1);
});

test('主动扫描不会改变已落点的指代结果，反悔或只选择时不移动',async()=>{
    const {ctx,app,calls,view}=await open();
    await app.setPoint(east);await ctx.add('先看看银杏面馆，另一家是青石面馆。');
    await ctx.add('我选了第二家面馆，明天再去。',true);
    assert.equal(view().point.name,east.name);
    await ctx.add('我已经去了第二家面馆。',true);
    assert.equal(view().point.name,'青石面馆');
    await app.scan();assert.equal(view().point.name,'青石面馆');assert.equal(view().awaiting,'');
    assert.deepEqual(calls,[]);
});
test('重抽到原地版本后不显示上个版本的待确认提示，切回恢复',async()=>{
    const {ctx,app,view}=await open();await app.setPoint(south);
    await ctx.add('你到杭州东站了。');await settle();assert.ok(view().results.length);
    const first={...ctx.chat[0]};
    ctx.chat[0]={...first,mes:'你在原地等车。',swipe_id:1};await ctx.eventSource.emit('MESSAGE_SWIPED',0);
    assert.equal(view().status,'');assert.equal(view().results.length,0);
    ctx.chat[0]=first;await ctx.eventSource.emit('MESSAGE_SWIPED',0);assert.equal(view().results.length,1);
});
test('模型复述旧站另一个称呼时，仍保留已经触发的新站确认',async()=>{
    const {ctx,app,view,calls}=await open();app.set('marker',true);await app.setPoint(east);
    await ctx.add('我已经抵达上海南站。',true);await ctx.add(reply('你想起了出发站。','杭州东站'));await settle();
    assert.equal(view().awaiting,'上海南站');assert.deepEqual(calls,['上海南站']);
});
