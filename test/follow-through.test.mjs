import {test} from 'node:test';
import assert from 'node:assert/strict';
import {host} from './host.js';
import {KEY,session} from '../session.js';
import {worldData} from '../world.js';
import {relative} from '../geo.js';

const origin={name:'钟楼广场',lat:31.24,lon:121.485};
const site=(name,dy,kind='医疗',type='pharmacy')=>({name,lat:origin.lat+dy,lon:origin.lon,kind,type});
const a=site('白鹭药房',.013),b=site('青石药房',.015);
const request='我想买药，给我推荐两家药房吧。';
const reply='江晏说：“第一家是白鹭药房，第二家是青石药房，你挑吧。”';
const wait=()=>new Promise(r=>setTimeout(r,0));
async function fixture({near=[],extra=[a,b],world=null}={}){
    const ctx=host(),lookups=[],surveys=[];let view;
    const provider={clear(){},
        nearby:async o=>o.name===origin.name?near:[],
        explore:async(o,r,t)=>{surveys.push({origin:o.name,r,t});return extra},
        search:async q=>{lookups.push(q);return[]},
    };
    const create=()=>session(()=>ctx,provider,v=>view=v,{get:async()=>world});
    const app=create();
    if(world){app.useWorld(world);await app.setPoint(world.places[0]);app.set('range',.05)}
    else {await app.set('enabled',true);await app.setPoint(origin)}
    const emit=(...args)=>ctx.eventSource.emit(...args);
    const ask=async text=>{await emit('GENERATION_AFTER_COMMANDS','normal',{},false);await ctx.add(text,true);await wait()};
    const answer=async text=>{await ctx.add(text);await emit('GENERATION_ENDED',ctx.chat.length);await wait()};
    return {ctx,app,create,read:()=>view,emit,ask,answer,lookups,surveys};
}

test('半径外的两家药房只在真实到场时定位，顺序服从上一条正文，地图距离不决定第二家',async()=>{
    for(const [text,target] of [[reply,b],['先看白鹭药房，再看青石药房。她指着图：“第一家青石药房，第二家白鹭药房。”',a]]){
        const {ctx,app,read,ask,answer,lookups,surveys}=await fixture();
        await ask(request);assert.match(ctx.prompt,/白鹭药房/);assert.match(ctx.prompt,/青石药房/);
        assert.equal(surveys.length,1);await answer(text);assert.equal(read().point.name,origin.name);
        assert.doesNotMatch(JSON.stringify(ctx.chatMetadata),/白鹭药房|青石药房/);
        await ask('我走进了第二家药房。');
        assert.equal(read().point.name,target.name);assert.equal(read().point.lat,target.lat);
        assert.equal(read().awaiting,'');assert.equal(read().journey.stops.length,2);
        assert.deepEqual(lookups,[]);assert.equal(read().radius,500);assert.equal(surveys.length,1);app.dispose();
    }
});

test('只说选择第二家，主请求应带上所指药房但不移人，正文到场后才切换',async()=>{
    const {ctx,app,read,ask,answer,lookups,surveys}=await fixture();
    await ask(request);await answer(reply);
    await ask('那就去第二家药房吧。');
    assert.equal(read().point.name,origin.name);assert.match(ctx.prompt,/当前位置：钟楼广场/);
    assert.match(ctx.prompt,/青石药房/);assert.equal(read().selected[0].name,b.name);
    assert.equal(surveys.length,1);
    await answer('你推门走进了青石药房。你已经抵达青石药房。');
    assert.equal(read().point.name,b.name);assert.deepEqual(lookups,[]);
    app.dispose();
});

test('在同一轮回复里直接抵达扩查点，不因陌生后缀或新的地名查询而漏掉',async()=>{
    const {ctx,app,read,ask,answer,lookups}=await fixture();
    await ask(request);await answer('你已经到达了青石药房。');
    assert.equal(read().point.name,b.name);assert.equal(read().awaiting,'');
    assert.deepEqual(lookups,[]);assert.ok(ctx.prompt.includes(b.name));app.dispose();
});

test('明确需要两家时只有一家近店才补查，同名或关闭扩查时不能假装可选',async()=>{
    const near=site('白鹭药房',.002);
    for(const mode of ['compare','single','off','limit']){
        const {ctx,app,ask,answer,read,surveys}=await fixture({near:[near],extra:[near,b]});
        if(mode==='off')app.set('maxRange',0);
        if(mode==='limit')app.set('count',1);
        await ask(mode==='single'?'想找药店买药。':request);
        assert.equal(surveys.length,+(mode==='compare'),mode);
        if(mode==='compare'){
            assert.match(ctx.prompt,/青石药房/);await answer(reply);
            await ask('我走进了第二家药房。');assert.equal(read().point.name,b.name);
        }else assert.doesNotMatch(ctx.prompt,/青石药房/);
        app.dispose();
    }
});

test('换目标、假设、取消、仅作计划，都不会凭推荐移动或把旧候选写入存档',async()=>{
    for(const line of ['我不去第二家药房。','先不去第二家药房。','我明天打算去第二家药房。','假如我走进了第二家药房呢？','我们坐着聊聊。']){
        const {ctx,app,ask,answer,read,surveys}=await fixture();
        await ask(request);await answer(reply);await ask(line);
        if(line.includes('不去'))assert.equal(surveys.length,1,line);
        assert.equal(read().point.name,origin.name,line);assert.equal(read().awaiting,'',line);
        await answer('你点了点头，仍坐在原地。');await ask('聊点别的。');
        assert.doesNotMatch(ctx.prompt,/青石药房|白鹭药房/);
        assert.doesNotMatch(JSON.stringify(ctx.chatMetadata),/青石药房|白鹭药房/);
        app.dispose();
    }
});

test('没有列入模型背景的扩查点、同名不同坐标和虚构推荐都要留给玩家确认',async()=>{
    for(const mode of ['limit','duplicate','invented','no-mention']){
        const {app,ask,answer,read,lookups}=await fixture({extra:mode==='duplicate'?[a,b,{...b,lat:b.lat-.010}]:[a,b]});
        if(mode==='limit')app.set('count',1);
        await ask(request);
        await answer(mode==='no-mention'?'你们继续交谈。':mode==='invented'?'第一家是白鹭药房，第二家是月球药房。':reply);
        await ask('我走进了第二家药房。');
        assert.equal(read().point.name,origin.name,mode);assert.equal(read().awaiting,'第二家药房');
        assert.deepEqual(lookups,[]);app.dispose();
    }
});

test('切换角色、修改回复、重抽、删楼、更改范围、手动选点、取消、重载都撤销旧候选',async()=>{
    for(const op of ['switch','edit','swipe','delete','range','manual','stop','reload']){
        const {ctx,app,read,ask,answer,emit,create}=await fixture();
        await ask(request);await answer(reply);let instance=app;
        if(op==='switch'){await ctx.change('B');await ctx.change('A')}
        if(op==='edit'){ctx.chat[1].mes+=' 编辑版';await emit('MESSAGE_EDITED',1)}
        if(op==='swipe'){ctx.chat[1].swipe_id=1;await emit('MESSAGE_SWIPED',1)}
        if(op==='delete'){ctx.chat.pop();await emit('MESSAGE_DELETED',1);await answer(reply)}
        if(op==='range')app.set('maxRange',1000);
        if(op==='stop')await emit('GENERATION_STOPPED');
        if(op==='manual')await app.setPoint(origin);
        if(op==='reload'){app.dispose();instance=create()}
        await ask('我走进了第二家药房。');
        assert.equal(read().point.name,origin.name,op);assert.equal(read().journey.unique,1);
        instance.dispose();
    }
});

function chart(note='',dy=.06){
    return worldData({id:'world-cross-check',width:1000,height:1000,widthKm:10,name:'水乡',places:[
        {id:'here',name:'银阁',x:.5,y:.5,note},
        {id:'bridge',name:'春河桥',x:.51,y:.5,kind:'桥梁'},
        {id:'ford',name:'白石渡',x:.5,y:.47,kind:'渡口'},
        {id:'alt',name:'青竹渡',x:.5,y:.5+dy,kind:'渡口'},
        {id:'hidden',name:'暗沙渡',x:.5,y:.70,kind:'渡口',hidden:true},
    ]});
}
const cross='我想过河，附近能从哪儿走？';
const setPin=(app,p,access,shared=true)=>{
    const target=app.pinTarget(p);assert.equal(app.applyPin(target,{...target.initial,access,shared}),'');
};
const record=(bridge,ford,source='亲见')=>{
    const lines=[['春河桥',bridge],['白石渡',ford]].map(([地点,action])=>({地点,状态:action.includes('恢复')?'通行':'中断',来源:source,依据:地点+action}));
    return lines.map(r=>r.依据+'。').join('')+'\n<SceneAtlas>'+JSON.stringify({位置:'原地',依据:'',变化:lines})+'</SceneAtlas>';
};
test('已分享的封桥、停航先参与扩查和排序，1 至 6 个位置都给远处未核实的替代渡口留位',async()=>{
    const w=chart(),{ctx,app,ask,read}=await fixture({world:w});
    setPin(app,w.places[1],'禁止通行');setPin(app,w.places[2],'停航');
    await ask(cross);
    for(const count of [1,2,6])for(const budget of [120,150,240,500]){
        app.set('count',count);app.set('budget',budget);
        assert.equal(read().selected[0]?.id,'alt',count+' '+budget);
        assert.ok(read().selected.length<=count);assert.ok(ctx.prompt.length<=budget);
        assert.match(ctx.prompt,/南约600米 · 青竹渡/);assert.match(ctx.prompt,/春河桥.*禁止通行/);
        assert.match(ctx.prompt,/白石渡.*停航/);assert.doesNotMatch(ctx.prompt,/暗沙渡|保证可用|青竹渡可通行|白石渡是否开航/);
        assert.match(ctx.prompt,/待核|未核|未知/);
        assert.equal(read().point.id,'here');assert.equal(read().range,.05);
    }
    app.dispose();
});
test('两处受阻且没有其他落点，明确说范围内没查到替代，不把停航又说成待核',async()=>{
    const w=chart(),{ctx,app,ask,read}=await fixture({world:w});app.set('maxRange',0);
    setPin(app,w.places[1],'禁止通行');setPin(app,w.places[2],'停航');await ask(cross);
    assert.match(ctx.prompt,/白石渡.*停航/);assert.doesNotMatch(ctx.prompt,/青竹渡|渡口是否开航待核/);
    assert.match(ctx.prompt,/未查到其他|未找到其他|未查到替代/);assert.equal(read().planning.extendedTo,0);
    app.dispose();
});
test('原图明确的封闭与停航会促使补查，旧事、假设、时段限制和已恢复不能按全时中断处理',async()=>{
    for(const [note,show] of [
        ['春河桥已封闭，禁止通行。白石渡停航了。',true],
        ['春河桥已解封。白石渡已经恢复通航。',false],
        ['春河桥上周封闭，现已恢复通行。白石渡夜间停航，白天仍可乘船。',false],
        ['如果春河桥封闭，就去码头。听说白石渡停航了。',false],
        ['春河桥附近的仓库已封闭。白石渡并未停航。',false],
        ['除集市日外春河桥不封闭。白石渡只在暴雨时停航。',false],
    ]){
        const {app,ctx,ask,read}=await fixture({world:chart(note)});app.set('count',1);await ask(cross);
        assert.equal(read().selected[0].id==='alt',show,note);
        if(show){assert.match(ctx.prompt,/春河桥已封闭/);assert.match(ctx.prompt,/白石渡停航/)}
        app.dispose();
    }
});
test('共享状态只有启用对应发送许可才生效，车辆限制不阻止步行，明确点名仍能查询封桥位置',async()=>{
    const w=chart(),{app,ctx,ask,read}=await fixture({world:w});
    app.set('count',1);setPin(app,w.places[1],'车辆禁行');setPin(app,w.places[2],'停航',false);
    await ask('我要步行过河。');assert.equal(read().selected[0].id,'bridge');assert.match(ctx.prompt,/车辆禁行/);
    assert.doesNotMatch(ctx.prompt,/停航/);
    setPin(app,w.places[2],'停航');await ask('我想开车过河。');assert.equal(read().selected[0].id,'alt');
    setPin(app,w.places[1],'禁止通行');await ask('春河桥在什么方向？现在能过河吗？');
    assert.equal(read().selected[0].id,'bridge');assert.match(ctx.prompt,/禁止通行/);assert.doesNotMatch(ctx.prompt,/春河桥可通行/);
    app.set('sendEnvironment',false);await ask(cross);assert.equal(read().selected[0].id,'bridge');
    assert.doesNotMatch(ctx.prompt,/禁止通行|停航/);app.dispose();
});
test('角色转述和未核实损毁不直接封路，确认、撤销、忽略与重开会马上更新替代地点',async()=>{
    const {app,ctx,ask,answer,read}=await fixture({world:chart()});app.set('updates',true);app.set('count',1);
    await answer(record('已封闭','停航了','传闻'));await ask(cross);
    assert.equal(read().selected[0].id,'bridge');assert.doesNotMatch(ctx.prompt,/（中断）/);
    await answer(record('被炸毁','被炸毁'));await ask(cross);
    assert.equal(read().selected[0].id,'bridge');
    for(const item of read().reports.filter(r=>r.pending))app.reviewReport(item);
    assert.equal(read().selected[0].id,'alt');assert.match(ctx.prompt,/青竹渡/);
    const bridge=()=>read().reports.find(r=>r.name==='春河桥'&&r.review);
    app.reviewReport(bridge());assert.equal(read().selected[0].id,'bridge');
    app.reviewReport(bridge());assert.equal(read().selected[0].id,'alt');
    app.toggleReport(bridge());assert.equal(read().selected[0].id,'bridge');
    app.toggleReport(bridge());await answer(record('已经恢复通行','已经恢复通行'));await ask(cross);
    assert.equal(read().selected[0].id,'bridge');assert.equal(read().planning.extendedTo,0);
    app.dispose();
});
test('现实图已知近桥和近渡口均停用时只补查一次，保留地名与相对位置，不把远处渡口当成已验证航线',async()=>{
    const bridge=site('春河桥',.001,'交通','bridge'),ford=site('白石渡',.002,'交通','ferry_terminal');
    const other=site('青竹渡',-.009,'交通','ferry_terminal');
    const {ctx,app,ask,read,surveys}=await fixture({near:[bridge,ford],extra:[bridge,ford,other]});
    app.set('count',2);setPin(app,bridge,'禁止通行');setPin(app,ford,'停航');await ask(cross);
    assert.equal(surveys.length,1);assert.equal(surveys[0].r,3000);
    assert.equal(read().selected[0].name,'青竹渡');assert.match(ctx.prompt,/南约1公里 · 青竹渡/);
    assert.match(ctx.prompt,/春河桥.*禁止通行/);assert.match(ctx.prompt,/白石渡.*停航/);
    assert.match(ctx.prompt,/待核|未核|未知/);assert.doesNotMatch(JSON.stringify(ctx.chatMetadata[KEY]),/青竹渡/);
    assert.ok(relative(origin,other).distance>500);app.dispose();
});

test('不编号的口头列表也能接“第二家”，回复只重复代词时不丢失原先推荐顺序',async()=>{
    const {ctx,app,read,ask,answer,surveys}=await fixture();
    await ask(request);await answer('江晏说：“青石药房、白鹭药房，你挑吧。”');
    await ask('那就去第二家吧。');assert.match(ctx.prompt,/白鹭药房/);
    assert.equal(read().point.name,origin.name);assert.equal(surveys.length,1);
    await answer('你走进了第二家药房。');
    assert.equal(read().point.name,a.name);assert.equal(read().point.lat,a.lat);
    app.dispose();
});
test('代称不从变量、隐藏标签、经过地、邻近参照或被否认的店名里猜',async()=>{
    for(const detail of ['不知道叫什么，路过青石药房再往前。','在青石药房的斜对面。','不是青石药房。','<think>青石药房</think>','<UpdateVariable>青石药房</UpdateVariable>','<SceneAtlas>{"依据":"青石药房"}</SceneAtlas>']){
        const {app,read,ask,answer,lookups}=await fixture();
        await ask(request);await answer('第一家是白鹭药房，第二家'+detail);
        await ask('我已经到了第二家药房。');assert.equal(read().point.name,origin.name,detail);
        assert.equal(read().awaiting,'第二家药房');assert.deepEqual(lookups,[]);app.dispose();
    }
});
test('同伴选第二家没有替玩家发起新查找，改问其他需求也不延续已选药店',async()=>{
    const {app,ctx,read,ask,answer,surveys}=await fixture();
    await ask(request);await answer(reply);
    await ask('她去第二家药房，我留在原地。');
    assert.equal(read().point.name,origin.name);assert.equal(surveys.length,1);
    assert.doesNotMatch(ctx.prompt,/白鹭药房|青石药房/);
    await answer('你目送她出门。');await ask('我想找个地方吃饭。');assert.equal(surveys.length,2);
    assert.doesNotMatch(ctx.prompt,/白鹭药房|青石药房/);app.dispose();
});

test('密集地图优先带最近的阻断；远处被点名的设施也能在上限内单独核对',async()=>{
    const w=worldData({id:'world-dense-crossing',name:'河谷',width:2000,height:1000,widthKm:10,places:
        Array.from({length:500},(_,i)=>({id:'p'+i,name:'第'+i+'河桥',kind:'桥梁',x:.4+i*.0005,y:.6,
            note:i%4?'第'+i+'河桥已封闭。':'道路仍然开放。',aliases:['水路'+i]}))});
    const {ctx,app,ask,read}=await fixture({world:w});app.set('range',1);app.set('count',2);
    await ask(cross);
    assert.deepEqual(read().selected.map(p=>p.name),['第4河桥','第8河桥']);
    assert.match(ctx.prompt,/第1河桥已封闭/);assert.doesNotMatch(ctx.prompt,/第15河桥|第17河桥/);
    await ask('我想过河，第251河桥在哪里，现在能走吗？');
    assert.equal(read().selected[0].name,'第251河桥');
    assert.match(ctx.prompt,/第251河桥.*封闭/);
    assert.ok(ctx.prompt.length<=240);app.dispose();
});

test('私有标注、关闭的标注分类与地图重名不可让本地或前置查询泄露额外信息',async()=>{
    const w=chart();const {ctx,ask,app,read}=await fixture({world:w});
    const t=app.pinTarget(w.places[1]);
    assert.equal(app.applyPin(t,{...t.initial,kind:'营地',name:'不可见的人文标注',shared:true,access:'禁止通行'}),'');
    app.set('sendCulture',false);await ask(cross);
    assert.doesNotMatch(ctx.prompt,/不可见|禁止通行|青竹渡/);assert.equal(read().planning.extendedTo,0);
    app.set('sendCulture',true);app.set('sendTransport',false);
    assert.doesNotMatch(ctx.prompt,/禁止通行|春河桥|白石渡|青竹渡/);
    app.dispose();
});

test('封桥与停航时遵守扩查上限和原图比例，不强行把未核实航线写成通行',async()=>{
    const w=chart('',.20);
    const {ctx,app,read,ask}=await fixture({world:w});
    setPin(app,w.places[1],'禁止通行');setPin(app,w.places[2],'停航');app.set('maxRange',1000);
    await ask(cross);assert.equal(read().planning.extendedTo,0);assert.doesNotMatch(ctx.prompt,/青竹渡/);
    app.set('maxRange',3000);assert.match(ctx.prompt,/青竹渡/);assert.doesNotMatch(ctx.prompt,/青竹渡（通行）|必能过河/);
    app.set('fog',true);assert.doesNotMatch(ctx.prompt,/青竹渡|暗沙渡/);
    app.set('fog',false);app.set('adapt',false);assert.doesNotMatch(ctx.prompt,/青竹渡/);
    w.widthKm=null;app.set('adapt',true);assert.doesNotMatch(ctx.prompt,/青竹渡|公里/);app.dispose();
});

test('现实地图上，未分享的封桥标注不会触发扩查；扩查失败仍保留已知限制',async()=>{
    const bridge=site('春河桥',.001,'交通','bridge'),ford=site('白石渡',.002,'交通','ferry_terminal');
    const {app,ctx,read,ask,surveys}=await fixture({near:[bridge,ford],extra:[]});
    setPin(app,bridge,'禁止通行',false);setPin(app,ford,'停航',false);
    await ask(cross);assert.equal(surveys.length,0);assert.doesNotMatch(ctx.prompt,/禁止通行|停航/);
    setPin(app,bridge,'禁止通行');setPin(app,ford,'停航');
    await ask(cross);assert.equal(surveys.length,1);
    assert.match(ctx.prompt,/禁止通行/);assert.match(ctx.prompt,/停航/);
    assert.match(ctx.prompt,/未找到其他|未查到其他/);assert.equal(read().planning.extendedTo,0);app.dispose();
});

test('提到封闭的桥以便绕行时不抢掉唯一候选，专问它的位置则仍指向原点位',async()=>{
    const bridge=site('春河桥',.001,'交通','bridge'),ford=site('白石渡',.002,'交通','ferry_terminal');
    const other=site('青竹渡',-.009,'交通','ferry_terminal');
    const {app,ctx,read,ask}=await fixture({near:[bridge,ford],extra:[bridge,ford,other]});
    app.set('count',1);app.set('budget',120);
    setPin(app,bridge,'禁止通行');setPin(app,ford,'停航');
    for(const q of ['春河桥已经封闭，白石渡停航，哪里还能过河？','我想从这里到河对岸，不能走春河桥。']){
        await ask(q);assert.equal(read().selected[0].name,'青竹渡');
        assert.match(ctx.prompt,/春河桥.*禁止通行/);assert.match(ctx.prompt,/白石渡.*停航/);
        assert.ok(ctx.prompt.length<=120);
    }
    await ask('春河桥在哪里，能过河吗？');assert.equal(read().selected[0].name,'春河桥');
    assert.doesNotMatch(ctx.prompt,/未找到其他/);assert.match(ctx.prompt,/春河桥.*禁止通行/);app.dispose();
});

test('自定义图按上轮实际可见候选突出所选地点，回答到场前不移动，不越过迷雾',async()=>{
    for(const farFirst of [false,true]){
        const w=worldData({id:'world-pharmacies',width:1000,height:1000,widthKm:10,name:'云泽',places:[
            {id:'res',x:.5,y:.5,name:'南驿'},{id:'a',x:.42,y:.5,name:'白鹭药房',kind:'医疗'},
            {id:'b',x:.7,y:.5,name:'青石药房',kind:'医疗'},{id:'c',x:.69,y:.5,name:'明月药房',kind:'医疗',hidden:true},
        ]});
        const {app,ctx,read,ask,answer,lookups,surveys}=await fixture({world:w});
        await ask(request);await answer(farFirst?'第一家是青石药房，第二家是白鹭药房。':reply);
        app.set('count',1);await ask('那就去第二家吧。');
        const goal=farFirst?'白鹭药房':'青石药房';
        assert.equal(read().point.name,'南驿');assert.equal(read().selected[0].name,goal);
        assert.ok(read().selected[0].focus);assert.ok(ctx.prompt.includes(goal));
        assert.doesNotMatch(ctx.prompt,/明月药房/);
        await answer('你已经走进了第二家药房。');assert.equal(read().point.name,goal);
        assert.deepEqual(lookups,[]);assert.deepEqual(surveys,[]);app.dispose();
    }
});

test('现实图近处也能延续明确的编号选择，不让距离更近的第一家抢走本轮焦点',async()=>{
    const {app,ctx,ask,answer,read,surveys}=await fixture({near:[site(a.name,.002),site(b.name,.003)],extra:[]});
    await ask(request);await answer(reply);await ask('第二家药房怎么走？');
    assert.equal(read().point.name,origin.name);assert.equal(read().selected[0].name,b.name);
    assert.equal(read().selected[0].focus,true);assert.match(ctx.prompt,/青石药房/);
    assert.equal(surveys.length,0);app.dispose();
});

test('同一句里写封桥和停航也能分别识别，例外情况和整句传言不自动封路',async()=>{
    for(const [note,first] of [
        ['春河桥已封闭，白石渡已停航。','alt'],
        ['春河桥已封闭；白石渡也停航了。','alt'],
        ['白石渡停航。春河桥临时封闭。','alt'],
        ['春河桥已封闭，白石渡停航，青竹渡可以通行。','alt'],
        ['春河桥已封闭，白石渡停航，今天已复航。','ford'],
        ['春河桥今天封闭，行人可以走。白石渡已停航。','bridge'],
        ['听说春河桥封闭，白石渡也停航了。','bridge'],
        ['如果春河桥封闭，白石渡停航。','bridge'],
        ['春河桥封闭。春河桥已恢复通行。白石渡停航。','bridge'],
    ]){
        const {app,ask,read,ctx}=await fixture({world:chart(note)});app.set('count',1);
        await ask(cross);assert.equal(read().selected[0]?.id,first,note);
        assert.match(ctx.prompt,/通行注记/);
        if(first==='alt')assert.doesNotMatch(ctx.prompt,/白石渡的航线和班次待核/);
        app.dispose();
    }
});

test('更正同一条说明里的桥时，不能抹掉仍在停航的另一处渡口',async()=>{
    const w=chart('春河桥已封闭，白石渡停航。'),{app,ctx,read,ask}=await fixture({world:w});
    app.set('count',2);setPin(app,w.places[1],'通行');await ask(cross);
    assert.equal(read().selected[0].name,'春河桥');
    assert.match(ctx.prompt,/白石渡.*停航/);assert.match(ctx.prompt,/春河桥·桥梁·通行/);
    assert.doesNotMatch(ctx.prompt,/春河桥已封闭/);app.dispose();
});

test('已扩查桥位的水系关系能跟随明确选择，不用再次查询几何数据',async()=>{
    const ctx=host();let view,requests=0;
    const first=site('江湾桥',.006,'交通','bridge'),second=site('清水桥',.007,'交通','bridge');
    const {coordinateKey}=await import('../geo.js');
    const app=session(()=>ctx,{clear(){},nearby:async()=>[],
        explore:async()=>{requests++;return [first,second]},
        environment:async()=>({lines:[],relate:sites=>sites.some(p=>p.name===second.name)?{[coordinateKey(second)]:{spans:'清水河'}}:{}}),
    },m=>view=m);
    await app.set('enabled',true);await app.setPoint(origin);
    await ctx.add('我要过河。',true);assert.match(ctx.prompt,/清水桥/);
    await ctx.add('江晏说：“第一座是江湾桥，第二座是清水桥。”');
    await ctx.add('清水桥怎么走？',true);
    assert.equal(requests,1);assert.equal(view.point.name,origin.name);assert.match(ctx.prompt,/清水桥/);
    assert.match(ctx.prompt,/桥位跨清水河/);app.dispose();
});

test('自制图扩查的目标进入手动识别候选，缺乏到场依据不能自动产生访问',async()=>{
    const w=chart('',.2),{app,ctx,ask,answer,read}=await fixture({world:w});
    await ask('我现在动身去青竹渡。');assert.match(ctx.prompt,/青竹渡/);
    await answer('雨快停了，你向同伴点了点头。');
    assert.equal(read().point.id,'here');await app.scan(false,true);
    assert.equal(read().point.id,'here');assert.equal(read().journey.unique,1);
    assert.equal(read().results[0]?.name,'青竹渡');app.dispose();
});

test('桥梁和渡口各自编号，带“渡”字的桥不会被当成渡口',async()=>{
    const first=site('外白渡桥',.007,'交通','bridge'),second=site('春河桥',.006,'交通','bridge');
    const {app,read,ask,answer,surveys}=await fixture({extra:[first,second]});
    await ask('附近过河能选哪两座桥？');await answer('第一座是外白渡桥，第二座是春河桥。');
    await ask('那就去第二座桥吧。');assert.equal(read().selected[0].name,'春河桥');
    assert.equal(read().point.name,origin.name);assert.equal(surveys.length,1);
    await answer('你已经走到了第二座桥。');assert.equal(read().point.name,'春河桥');
    app.dispose();
});

test('顿号列举的陌生地点也占原位，不能跳过中间的虚构药房把第三家当第二家',async()=>{
    const lines=[
        ['江晏说：“白鹭药房、月球药房、青石药房，你选吧。”',null],
        ['我推荐月光药房、白鹭药房、青石药房。',a.name],
        ['我推荐月光药房、白鹭药房。',a.name],
        ['第一家青石药房，第二家要么白鹭药房要么青石药房。',null],
        ['第一家白鹭药房，第二家可能是月光药房或青石药房。',null],
        ['“第一家是白鹭药房，第二家是青石药房。”',b.name],
    ];
    for(const [line,expected] of lines){
        const {app,read,ask,answer,lookups}=await fixture();
        await ask(request);await answer(line);await ask('我走进了第二家药房。');
        assert.equal(read().point.name,expected||origin.name,line);
        assert.equal(read().awaiting,expected?'':'第二家药房',line);
        assert.deepEqual(lookups,[]);app.dispose();
    }
});
