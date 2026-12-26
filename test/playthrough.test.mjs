import {test} from 'node:test';
import assert from 'node:assert/strict';
import {host} from './host.js';
import {session} from '../session.js';
import {detectScene} from '../locate.js';
import {worldData} from '../world.js';
import {routeFor,tripHint} from '../journey.js';

function islands(hours=[4,6]) {
    return worldData({id:'world-tides',name:'潮汐群岛',width:2000,height:1400,widthKm:480,
        places:[
            {id:'port',name:'潮生港',x:.381,y:.58,kind:'港口',note:'西接海岸小道，东有去白石渡的帆船。'},
            {id:'ford',name:'白石渡',x:.5,y:.47,kind:'渡口'},
            {id:'city',name:'银帆城',x:.686,y:288/700,kind:'城镇'},
            {id:'light',name:'长风灯塔',x:.808,y:172/700,kind:'地标'},
            {id:'inn',name:'行商驿',x:.632,y:.736,kind:'住宿'},
            {id:'ruins',name:'沉钟遗址',x:.534,y:.786,kind:'遗迹',hidden:true,note:'退潮才会显露的旧钟楼。'},
            {id:'hill',name:'鹤丘',x:.326,y:.743,kind:'自然'},
        ],
        routes:[
            {from:'port',to:'ford',mode:'乘船',km:75,hours:hours[0]},
            {from:'ford',to:'city',mode:'乘船',km:101,hours:hours[1]},
        ]});
}
async function lab(origin=0,w=islands()) {
    const ctx=host();let view;const external=[];
    const provider={clear(){},async search(q){external.push(q);return []},async nearby(p){external.push(p);return []}};
    const app=session(()=>ctx,provider,v=>view=v,{get:async()=>w});
    app.useWorld(w);await app.setPoint(w.places[origin]);app.set('sendTrip',true);
    return {app,ctx,w,view:()=>view,external};
}
const user=text=>detectScene({is_user:true,mes:text},'',islands().places.map(p=>p.name));
const tag=p=>'\n<SceneLocation>'+p+'</SceneLocation>';

test('时间相同的两条航线，发送前必须能分辨每一段耗时、路程和未给定的等待时间',async()=>{
    const samples=[];
    for(const hours of [[4,6],[7.5,2.5]]) {
        const {app,w,ctx}=await lab(0,islands(hours));app.plan(w.places[2]);
        for(const stage of ['计划','途中']) {
            assert.ok(ctx.prompt.length<=240);
            assert.match(ctx.prompt,/白石渡.*75公里/);assert.match(ctx.prompt,/银帆城.*101公里/);
            assert.match(ctx.prompt,/176公里.*10小时/);
            assert.match(ctx.prompt,/班次.*未知|等候.*未知/);
            if (hours[0]===7.5)assert.match(ctx.prompt,/7小时30分.*2小时30分/);
            else assert.match(ctx.prompt,/4小时.*6小时/);
            if(stage==='计划'){samples.push(ctx.prompt);app.depart();}
        }
    }
    assert.notEqual(...samples);
});
test('有同行者、换船和时间跳转的实测到达句，不能沿用白石渡到下一轮',()=>{
    for(const s of ['四个钟头过去，船终于靠岸。我已经在白石渡下了船，把包搁到长凳上。','我和海棠在白石渡下船了。','我终于在白石渡上岸了。']){
        assert.equal(user(s),'白石渡',s);
    }
    for(const s of ['我和海棠换了船，六个小时后终于抵达银帆城。把行李寄存好，我在港边停下来。','我换乘了渡轮，两小时后抵达了银帆城。','我上了船，半天后已经到了银帆城。']){
        assert.equal(user(s),'银帆城',s);
    }
    for (const s of ['海棠换了船，六小时后终于抵达银帆城。','我和海棠计划换船，六小时后抵达银帆城。','我想起上次在白石渡下船。','我还没在白石渡下船。','我换了船，六个小时后会抵达银帆城。','我在白石渡下船之前睡着了。']){
        assert.ok(!['白石渡','银帆城'].includes(user(s)),s);
    }
});
test('转船分开记账，相同回复标记不重记，漏标仍能到站，重抽和撤销不串行程',async()=>{
    const {app,w,ctx,view,external}=await lab();app.set('marker',true);app.plan(w.places[2]);app.depart();
    await ctx.add('在甲板上吹风。',true);await ctx.add('船还在航行。'+tag('途中'));
    await ctx.add('我已经在白石渡下了船。',true);
    assert.match(ctx.prompt,/当前位置：白石渡/);assert.doesNotMatch(ctx.prompt,/尚未抵达|未出发/);
    assert.match(ctx.prompt,/中转.*101公里.*6小时/);
    assert.equal(view().journey.stops.at(-1).travel?.km,75);
    await ctx.add('你下船等候。'+tag('白石渡'));
    assert.equal(view().journey.stops.length,2);
    await ctx.add('我和海棠换了船，六个小时后终于抵达银帆城。',true);
    assert.match(ctx.prompt,/当前位置：银帆城/);assert.match(ctx.prompt,/长风灯塔/);
    await ctx.add('旅伴把行李寄存好。');
    assert.deepEqual(view().journey.stops.map(x=>x.travel?.km),[undefined,75,101]);
    assert.equal(view().route,null);assert.deepEqual(external,[]);
    assert.equal(view().journey.routesKm,176);assert.equal(view().journey.routesHours,10);
    assert.notEqual(view().journey.km,view().journey.routesKm);
    ctx.chat.splice(-2);await ctx.eventSource.emit('MESSAGE_DELETED');
    assert.equal(view().point.id,'ford');assert.equal(view().route.km,101);
    assert.equal(view().journey.routesKm,75);assert.equal(view().journey.routesHours,4);
    app.cancelPlan();await app.setPoint(w.places[2]);
    assert.equal(view().journey.stops.at(-1).travel,null);
});
test('未出发就改主意、偏离既定航线，不补写没走过的路段或停靠点',async()=>{
    const {app,w,view}=await lab();app.plan(w.places[2]);await app.setPoint(w.places[1]);
    assert.ok(!view().journey.stops.at(-1).travel);
    app.depart();await app.setPoint(w.places[4]);await app.setPoint(w.places[2]);
    assert.ok(!view().journey.stops.at(-1).travel);
});
test('代称只在上轮已提及且唯一的可见标注中解析，抵达后本轮就能读到地标说明',async()=>{
    const {app,ctx,view,external}=await lab(4);app.set('fog',true);
    await ctx.add('她指向西边：“五十公里，沉钟遗址。”');
    await ctx.add('两天后，我终于抵达了那片遗迹。我把包放在脚边。',true);
    assert.equal(view().point.id,'ruins');assert.match(ctx.prompt,/退潮才会显露的旧钟楼/);
    await ctx.add('我回到了刚才住的驿站。',true);assert.equal(view().point.id,'inn');
    assert.deepEqual(external,[]);
    const other=await lab(0);other.app.set('fog',true);
    await other.ctx.add('有人讲过沉钟遗址。');await other.ctx.add('我抵达了那片遗迹。',true);
    assert.notEqual(other.view().point?.id,'ruins');assert.doesNotMatch(other.ctx.prompt,/沉钟遗址/);
});
test('迷雾给出本轮附近的实际条数，预算裁剪后仍然正确，不能补造没列出的标注',async()=>{
    const {app,ctx,w}=await lab();app.set('fog',true);
    assert.match(ctx.prompt,/鹤丘/);assert.match(ctx.prompt,/仅.*1处/);assert.match(ctx.prompt,/勿编|不要虚构|不可补/);
    assert.doesNotMatch(ctx.prompt,/白石渡|沉钟遗址|去未探索处/);
    for(const budget of [120,150,240,500]) {
        app.set('budget',budget);
        const n=ctx.prompt.split('\n').filter(l=>/^[东西南北]+约/.test(l)).length;
        assert.ok(ctx.prompt.length<=budget);assert.ok(ctx.prompt.includes(n+'处'));
    }
    await app.setPoint(w.places[2]);app.set('range',.05);
    assert.match(ctx.prompt,/0处|暂无已知|未列出/);
});
test('长线路在低字数下不截断数字和地名，也不把推算说成地图里有班次',()=>{
    const w=islands();const r=routeFor(w,w.places[0],w.places[2],'步行',5,w.places);
    for(const n of [20,35,45,60,75,100,240]) {
        const text=tripHint(r,false,n);assert.ok(text.length<=n);
        if(text)assert.match(text,/银帆城/);
    }
});

test('启用行程时，同一沿途地点不同时报直线和航线公里，其他邻近地点仍有距离',async()=>{
    const {app,w,ctx,view}=await lab();
    app.plan(w.places[2]);
    assert.match(ctx.prompt,/白石渡.*75公里/);
    assert.match(ctx.prompt,/银帆城.*101公里/);
    assert.doesNotMatch(ctx.prompt,/约[\d.]+公里 · (白石渡|银帆城)/);
    assert.match(ctx.prompt,/西南约[\d.]+公里 · 鹤丘/);
    assert.ok(view().selected.find(p=>p.id==='ford').distance>0);
    assert.match(ctx.prompt,/班次.*未知.*勿/);
    app.set('sendTrip',false);
    assert.match(ctx.prompt,/约[\d.]+公里 · 白石渡/);
    assert.doesNotMatch(ctx.prompt,/行旅计划/);
});

test('问附近灯塔时优先标注，不把城内说明的白帆塔当成目的地，小预算也能看到地标',async()=>{
    const w=islands();w.places[2].note='白帆塔是往来船只的路标。';
    w.places.push({id:'other',x:.688,y:.411,name:'早市',kind:'商店',aliases:[],note:''});
    const {app,ctx,view}=await lab(2,w);
    assert.match(ctx.prompt,/白帆塔/);
    app.set('count',1);app.set('budget',120);
    await ctx.add('听说附近有座灯塔？今天不动了，明早走哪边，离这儿有多远？',true);
    assert.equal(view().point.name,'银帆城');
    assert.match(ctx.prompt,/长风灯塔.*东北.*80\.8公里/);
    assert.doesNotMatch(ctx.prompt,/白帆塔/);
    assert.equal(view().point.note,w.places[2].note);
    assert.ok(ctx.prompt.length<=120);
    app.set('fog',true);
    assert.doesNotMatch(ctx.prompt,/长风灯塔/);
});
test('同类型有多处时不擅自选定，完整名称和唯一别名可区分',async()=>{
    const w=islands();
    w.places.push({id:'second',name:'旧灯塔',aliases:['南灯'],x:.60,y:.57,kind:'地标'});
    const {app,ctx,view}=await lab(2,w);
    await ctx.add('附近有没有灯塔？',true);
    assert.ok(!view().selected.some(p=>p.focus));
    await ctx.add('南灯在什么方向？',true);assert.equal(view().selected[0].id,'second');
    assert.match(ctx.prompt,/旧灯塔/);
    await ctx.add('长风灯塔离我多远？',true);assert.equal(view().selected[0].id,'light');
    app.set('range',.05);assert.doesNotMatch(ctx.prompt,/长风灯塔/);
});

test('规划后直接在聊天登船，不点出发也按原计划记录分段，撤回登船消息可恢复',async()=>{
    const {ctx,app,w,view}=await lab();app.plan(w.places[2]);
    await ctx.add('我登上了去白石渡的船。',true);
    assert.equal(view().awaiting,'途中');assert.ok(view().moving);
    ctx.chat.pop();await ctx.eventSource.emit('MESSAGE_DELETED');
    assert.ok(!view().moving);assert.match(ctx.prompt,/未出发/);
    await ctx.add('我登上了去白石渡的船。',true);
    await ctx.add('四个钟头过去。我已经在白石渡下了船。',true);
    assert.equal(view().journey.stops.at(-1).travel.km,75);
    assert.match(ctx.prompt,/中转停留.*船上用时约6小时/);
    await ctx.add('我和海棠换了船，六个小时后终于抵达银帆城。',true);
    assert.equal(view().journey.stops.at(-1).travel.km,101);assert.equal(view().route,null);
});
test('短预算优先保留首个附近地点，规划与普通摘要都不得超过上限',async()=>{
    const {ctx,app,w,view}=await lab();
    app.plan(w.places[2]);
    for(const budget of [120,150,200,240,300,400,500]){
        app.set('budget',budget);assert.ok(ctx.prompt.length<=budget);
        assert.ok(ctx.prompt.includes(view().selected[0].name),budget+' 字的首条周边被挤掉');
        assert.match(ctx.prompt,/行旅计划.*未出发/);
    }
});
test('明确另往异地的班船不套用原计划，取消或回退后不误算旧航线',async()=>{
    const {app,ctx,w,view}=await lab();app.plan(w.places[2]);
    await ctx.add('我登上了开往琥珀湾的船。',true);
    assert.equal(view().awaiting,'途中');assert.doesNotMatch(ctx.prompt,/白石渡|银帆城/);
    ctx.chat.pop();await ctx.eventSource.emit('MESSAGE_DELETED');
    assert.match(ctx.prompt,/行旅计划.*银帆城/);assert.equal(view().journey.stops.length,1);
});
