import {test} from 'node:test';
import assert from 'node:assert/strict';
import {session,KEY} from '../session.js';
import {worldData} from '../world.js';
import {allowedPins,asChoice,loadPins,pinLimit,suggest} from '../pins.js';
import {host} from './host.js';

const chart=id=>worldData({id:id||'world-personal',name:'谷地',width:1000,height:750,widthKm:20,places:[
    {id:'post',x:.4,y:.4,name:'南驿',note:'小河桥可通行。北面是低山。'},
    {id:'river',x:.42,y:.4,name:'小河桥',kind:'交通'},
    {id:'shelter',x:.5,y:.3,name:'花田村',kind:'城镇'},
    {id:'inn',x:.41,y:.42,name:'云桥客栈',kind:'住宿'},
    {id:'secret',x:.8,y:.9,name:'光明阁',kind:'地标',hidden:true,aliases:['楼顶天台']},
]});
const home={name:'中心广场',lat:30.00,lon:120.00},bridge={name:'河口大桥',lat:30.003,lon:120.00,kind:'交通',type:'bridge'};
const fixture=async(world=chart())=>{
    const ctx=host(),calls=[];let view;
    const provider={clear(){},search:async q=>{calls.push(['search',q]);return[]},nearby:async p=>{calls.push(['near',p.name]);return [bridge]}};
    const create=()=>session(()=>ctx,provider,s=>view=s,{get:async()=>world});
    const app=create();
    if(world){app.useWorld(world);await app.setPoint(world.places[0])}
    else {await app.set('enabled',true);await app.setPoint(home)}
    return {ctx,app,world,create,calls,read:()=>view};
};
const save=(app,p,data={})=>{
    const target=app.pinTarget(p);assert.ok(target);
    assert.equal(app.applyPin(target,{...target.initial,...data}),'');
};

test('先填好已有地点类型，默认只自己看，不移动、不增加到访、不改共享地图',async()=>{
    const {app,ctx,world,read}=await fixture();
    const before=ctx.prompt,physical=structuredClone(world),site=world.places[1];
    assert.deepEqual(app.pinTarget(site).initial,{name:'小河桥',kind:'桥梁',shared:false,access:''});
    save(app,site,{name:'北侧关卡',access:'禁止通行'});
    assert.deepEqual(world,physical);
    assert.equal(ctx.prompt,before);assert.equal(read().point.id,'post');assert.equal(read().journey.unique,1);
    assert.equal(read().pins.length,1);assert.match(ctx.prompt,/小河桥可通行/);
    assert.equal(suggest({name:'金陵东路渡口',lat:30,lon:120},false).kind,'渡口');
    const b=app.pinTarget(site);assert.equal(b.initial.name,'北侧关卡');
    save(app,site,{shared:true});assert.equal(read().pins.length,1);
    assert.match(ctx.prompt,/北侧关卡（图名小河桥）·桥梁·禁止通行/);assert.doesNotMatch(ctx.prompt,/小河桥可通行/);
    assert.doesNotMatch(ctx.prompt,/情报来源|备注|标注人|亲见|传闻/);
    save(app,site,{shared:false});assert.equal(ctx.prompt,before);
    assert.equal(app.applyPin(app.pinTarget(site),null),'');assert.equal(read().pins.length,0);
    assert.equal(ctx.prompt,before);app.dispose();
});

test('标注不写入共享图库，不跟随角色或切换的地图，重载可恢复并能单独删除',async()=>{
    const {world,app,ctx,read,create}=await fixture();const site=world.places[1];
    save(app,site,{name:'北侧岗亭',access:'仅步行',shared:true});
    const old=JSON.parse(JSON.stringify(ctx.chatMetadata));assert.doesNotMatch(JSON.stringify(old),/北面是低山/);
    app.useWorld(chart('world-alternate'));await app.setPoint(site);
    assert.equal(read().pins.length,0);assert.doesNotMatch(ctx.prompt,/北侧岗亭/);
    app.useWorld(world);assert.match(ctx.prompt,/北侧岗亭/);
    await ctx.change('B');app.useWorld(world);await app.setPoint(site);assert.equal(read().pins.length,0);
    assert.doesNotMatch(ctx.prompt,/北侧岗亭/);await ctx.change('A');await new Promise(r=>setTimeout(r,0));assert.match(ctx.prompt,/北侧岗亭/);
    app.dispose();ctx.chatMetadata=old;const second=create();await new Promise(r=>setTimeout(r,0));
    assert.match(ctx.prompt,/北侧岗亭/);second.clear();assert.equal(read().pins.length,1);assert.equal(ctx.prompt,'');
    second.dispose();
});

test('自定义图空白处只填名字即可，未标比例尺用图宽，迷雾不泄漏已隐藏的原图点',async()=>{
    const w=chart();w.widthKm=null;
    const {app,ctx,read}=await fixture(w);const place={x:.45,y:.44};
    const fields=app.pinTarget(place);
    assert.equal(fields.initial.name,'');save(app,place,{name:'补给站',shared:true});
    assert.match(ctx.prompt,/图宽[\d.]+%·补给站/);assert.doesNotMatch(ctx.prompt,/公里/);
    const secret=app.pinTarget(w.places[4]);
    assert.ok(app.applyPin(secret,{...secret.initial,name:'秘密点',shared:true}));
    const far={x:.91,y:.5};
    save(app,far,{name:'山口老屋',shared:true});app.set('fog',true);
    assert.ok(read().pins.every(pin=>pin.name!=='山口老屋'));
    assert.doesNotMatch(ctx.prompt,/山口老屋|光明阁|楼顶天台/);
    app.set('fog',false);assert.equal(read().pins.length,2);app.dispose();
});

test('在线图支持同一参照的别名、到达和读图，查询私有或虚构标注不把名字发给地名服务',async()=>{
    const {ctx,app,read,calls}=await fixture(null);
    const p={lat:30.001,lon:120.001};
    save(app,p,{name:'月亮茶房',kind:'餐饮'});assert.equal(read().point.name,home.name);
    assert.doesNotMatch(ctx.prompt,/月亮茶房/);
    await app.search('月亮茶房');
    assert.equal(read().results.length,1);assert.equal(read().results[0].name,'月亮茶房');
    app.dismiss();await ctx.add('我已经抵达月亮茶房。',true);
    assert.doesNotMatch(ctx.prompt,/月亮茶房/);assert.equal(read().point.name,home.name);
    save(app,p,{shared:true});assert.match(ctx.prompt,/月亮茶房/);
    await ctx.add('我终于到了月亮茶房。',true);
    assert.equal(read().point.lat,p.lat);assert.match(ctx.prompt,/此处·月亮茶房/);
    save(app,p,{shared:false});assert.doesNotMatch(ctx.prompt,/月亮茶房/);
    assert.ok(!calls.some(([type,value])=>type==='search'||value.includes('月亮茶房')));
    assert.ok(!JSON.stringify(read().trail).includes('月亮茶房'));app.dispose();
});

test('拒绝跨聊天提交、同名错误绑定、旧表单覆盖以及模板、脚本与无效状态',async()=>{
    const {app,ctx,read,world}=await fixture();
    const point=world.places[1],stale=app.pinTarget(point);
    const proposal={name:'新营地',kind:'营地',shared:true,access:'受限'};
    for(const invalid of [{name:''},{name:'<img>'},{name:'{{user}}'},{name:'未知'},{name:'花田村'},{name:'楼顶天台'},{kind:'任意脚本'},{access:'炸毁'}]){
        assert.ok(app.applyPin(stale,{...proposal,...invalid}));assert.equal(read().pins.length,0);
    }
    save(app,point,proposal);assert.ok(app.applyPin(stale,proposal));assert.equal(read().pins.length,1);
    const edit=app.pinTarget(point);await ctx.change('other');app.useWorld(world);
    assert.ok(app.applyPin(edit,null));assert.ok(app.applyPin(edit,proposal));assert.equal(read().pins.length,0);app.dispose();
});

test('标注与见闻共存，模型不能覆盖玩家设定，删掉标注可还原原来的警示',async()=>{
    const {ctx,app,world,read}=await fixture();
    app.set('updates',true);
    await ctx.add('小河桥通车了。\n<SceneAtlas>{"位置":"原地","依据":"","变化":[{"地点":"小河桥","状态":"通行","来源":"亲见","依据":"小河桥通车了。"}]}</SceneAtlas>');
    assert.match(ctx.prompt,/小河桥（通行）/);
    save(app,world.places[1],{access:'车辆禁行',shared:true});
    assert.equal(read().reports.length,1);assert.equal(read().pins.length,1);
    assert.doesNotMatch(ctx.prompt,/小河桥（通行）|小河桥可通行/);assert.match(ctx.prompt,/小河桥·桥梁·车辆禁行/);
    app.set('sendTransport',false);assert.doesNotMatch(ctx.prompt,/小河桥|车辆禁行/);assert.equal(read().pins.length,1);
    app.set('sendTransport',true);app.set('sendEnvironment',false);assert.doesNotMatch(ctx.prompt,/车辆禁行/);
    app.set('sendEnvironment',true);app.applyPin(app.pinTarget(world.places[1]),null);assert.match(ctx.prompt,/小河桥（通行）/);
    app.dispose();
});

test('模型背景的上限和目标优先级仍有效，未分享名称不进入额外模型候选',async()=>{
    const {app,ctx,read}=await fixture();let request;
    ctx.chatCompletionSettings={chat_completion_source:'deepseek'};ctx.ChatCompletionService={processRequest:async b=>{request=b;return {content:'{"需要":["人群"],"优先":[]}'}}};
    app.configurePlanner('flash');
    for(let i=0;i<12;i++)save(app,{x:.39,y:.401+i*.001},{name:'私用标记'+i,kind:'营地',shared:i%2===0});
    for(const budget of [120,150,200,240,300,400,500]){
        app.set('budget',budget);app.set('count',2);
        await ctx.eventSource.emit('GENERATION_AFTER_COMMANDS','normal',{},false);await ctx.add('我想找个地方，花田村在哪儿？',true);
        assert.ok(ctx.prompt.length<=budget);assert.match(ctx.prompt,/花田村/);
        assert.doesNotMatch(ctx.prompt,/私用标记(?:1|3|5|7|9|11)(?!\d)/);
        assert.ok(read().selected.length+(ctx.prompt.match(/私用标记/g)||[]).length<=2);
        assert.doesNotMatch(JSON.stringify(request),/私用标记/);
    }
    app.dispose();
});

test('损坏存档严格限量，未共享的布尔值与自定义字段不得穿过白名单',()=>{
    const validPin={point:bridge,name:'临江哨所',id:'pin-1234',kind:'营地',access:'需许可',shared:'yes',note:'个人秘密'};
    const copy=loadPins([null,{},validPin,validPin,{...validPin,id:'pin-4567',name:'另一处',point:{lat:222,lon:0}}],false);
    assert.equal(copy.length,1);assert.equal(copy[0].shared,false);assert.equal(copy[0].note,undefined);
    assert.equal(allowedPins({pins:copy},null,[]).length,1);
    assert.equal(asChoice(copy[0]).name,'临江哨所');assert.equal(loadPins(copy,true).length,0);
    const over=Array.from({length:122},(_,i)=>({...validPin,id:'pin-test'+i,name:'地点'+i,point:{lat:30+i*.001,lon:121}}));
    assert.equal(loadPins(over,false).length,pinLimit);
});

test('多处无关标注不会挤掉过河要用的桥和渡口，位置、方向、限制经受字数压力',async()=>{
    const w=chart();w.places.push({id:'ferry',name:'西竹渡',kind:'渡口',x:.4,y:.32,aliases:[],note:''});
    const {app,ctx,read}=await fixture(w);
    for(let i=0;i<8;i++)save(app,{x:.4+i*.001,y:.45},{name:'驿站'+i,kind:'住宿',shared:true,access:'受限'});
    app.set('count',2);
    for(const n of [120,150,180,240,300,500]){
        app.set('budget',n);await ctx.add('我想去江对面。',true);
        assert.deepEqual(read().selected.map(p=>p.id),['river','ferry']);
        assert.ok(ctx.prompt.length<=n);
        assert.match(ctx.prompt,/东约400米 · 小河桥/);assert.match(ctx.prompt,/北约1.2公里 · 西竹渡/);
        assert.doesNotMatch(ctx.prompt,/驿站\d/);
    }
    app.dispose();
});

test('同一标注另一个编辑版本已保存时，旧表单不能覆盖',async()=>{
    const {app,ctx,world}=await fixture();
    const site=world.places[1];
    save(app,site,{shared:true,access:'受限'});
    const old=app.pinTarget(site);
    save(app,site,{access:'车辆禁行'});
    assert.ok(app.applyPin(old,{...old.initial,access:'通行'}));
    assert.match(ctx.prompt,/车辆禁行/);app.dispose();
});

const destructive='小河桥被炸毁了。';
const damage=(quote=destructive,place='小河桥',source='亲见')=>quote+'\n<SceneAtlas>'+JSON.stringify({
    位置:'原地',依据:'',变化:[{地点:place,状态:'中断',来源:source,依据:quote}],
})+'</SceneAtlas>';
test('整桥毁坏先列为待核，确认只对当前回复版本生效，支持重载和撤销，不修改底图或原文',async()=>{
    const {world,ctx,app,read,create}=await fixture();
    const map=structuredClone(world);app.set('updates',true);await ctx.add(damage());
    const first=read().reports[0];assert.equal(first.pending,true);
    assert.equal(read().signals.get('小河桥').icon,'?');
    assert.match(ctx.prompt,/小河桥（通行待核）/);assert.doesNotMatch(ctx.prompt,/炸毁|小河桥可通行|小河桥（中断）/);
    app.reviewReport(first);assert.match(ctx.prompt,/小河桥（中断）/);assert.equal(read().signals.get('小河桥').icon,'!');
    const m=ctx.chat[0];m.mes='雨停了。';m.swipe_id=1;await ctx.eventSource.emit('MESSAGE_SWIPED',0);
    assert.match(ctx.prompt,/小河桥可通行/);assert.equal(read().reports.length,0);
    m.mes=damage();m.swipe_id=0;await ctx.eventSource.emit('MESSAGE_SWIPED',0);assert.match(ctx.prompt,/小河桥（中断）/);
    assert.deepEqual(world,map);assert.equal(ctx.chat[0].mes,damage());app.dispose();
    ctx.chatMetadata=JSON.parse(JSON.stringify(ctx.chatMetadata));const second=create();await new Promise(r=>setTimeout(r,0));
    assert.equal(read().reports[0].pending,false);second.reviewReport(read().reports[0]);
    assert.match(ctx.prompt,/小河桥（通行待核）/);assert.equal(read().pins.length,0);
    assert.doesNotMatch(JSON.stringify(ctx.chatMetadata),/炸毁/);second.dispose();
});

test('同名、来源为传闻或桥边爆炸时不能确认永久地理变化，不会自动落图',async()=>{
    const w=chart();w.places.push({...w.places[1],id:'second-bridge',x:.88});
    const {app,ctx,read}=await fixture(w);app.set('updates',true);await ctx.add(damage());
    const item=read().reports[0];assert.equal(item.ambiguous,true);app.reviewReport(item);
    assert.doesNotMatch(ctx.prompt,/小河桥（中断）/);assert.equal(read().pins.length,0);
    await ctx.change('next');app.useWorld(chart());await app.setPoint(w.places[0]);app.set('updates',true);
    await ctx.add(damage('小河桥附近的仓库被炸毁。'));assert.equal(read().reports.length,0);
    await ctx.add(damage('小河桥被炸毁。','小河桥','传闻'));
    assert.equal(read().reports[0].review,undefined);app.reviewReport(read().reports[0]);app.reviewReport(item);
    assert.match(ctx.prompt,/小河桥（通行待核）/);assert.doesNotMatch(ctx.prompt,/小河桥（中断）/);app.dispose();
});
