import {test} from 'node:test';
import assert from 'node:assert/strict';
import {host} from './host.js';
import {KEY,session} from '../session.js';
import {worldData} from '../world.js';
import {isFerry,neededRange,planFor,surveyTags} from '../intent.js';
import {selectContext,readPlan,planTurn,PLAN_RULE} from '../survey.js';
import {createProvider} from '../provider.js';
import {coordinateKey,relative,summary,relationText} from '../geo.js';
import {sceneGeometry} from '../spatial.js';
import {validateRecord} from '../updates.js';

const options={range:.05,radius:500,maxRange:30000,count:6,adapt:true,sendEnvironment:true,sendNature:true,sendTransport:true,sendCulture:true,infoWater:true,infoRoads:true};
const map=()=>worldData({id:'world-river10',name:'双河镇',width:1000,height:1000,widthKm:10,places:[
    {id:'here',name:'银阁',x:.5,y:.5,region:'云水谷地',elevationM:75,note:'东侧春渡桥已封闭，禁止通行。北岸为丘陵。剧情备注：附近有秘密接头人。'},
    {id:'bridge',name:'春渡桥',kind:'交通',x:.54,y:.50},
    {id:'ferry',name:'青竹渡',kind:'渡口',x:.5,y:.31},
    {id:'tea',name:'栖霞茶楼',kind:'茶楼',x:.506,y:.31},
    {id:'store',name:'红叶纸铺',kind:'商店',x:.51,y:.5},
    {id:'hidden',name:'隐沙渡',kind:'渡口',x:.22,y:.29,hidden:true,aliases:['幽冥岛']},
    {id:'high',name:'栖云峰',kind:'自然',x:.85,y:.5,elevationM:380},
    {id:'cafe',name:'馆前咖啡',kind:'餐饮',x:.50,y:.49},
    {id:'pub',name:'驿前餐厅',kind:'餐饮',x:.51,y:.51},
    {id:'shop',name:'白鹤药房',kind:'医疗',x:.52,y:.5},
]});
const point={name:'钟楼广场',lat:31.24,lon:121.485};
const marker=(place,quote,items=[])=>quote+'\n<SceneAtlas>'+JSON.stringify({位置:place,依据:quote,变化:items})+'</SceneAtlas>';
const profile=(ctx,handle)=>{
    ctx.chatCompletionSettings={chat_completion_source:'deepseek'};
    ctx.ChatCompletionService={processRequest:handle};
};
const make=async({world=map(),provider={},ctx=host()}={})=>{
    ctx.name1='南星';let view;
    const app=session(()=>ctx,{nearby:async()=>[],clear(){},...provider},s=>view=s,{get:async()=>world});
    if(world){app.useWorld(world);await app.setPoint(world.places[0]);app.set('range',.05)}
    else{await app.set('enabled',true);await app.setPoint(point)}
    return {ctx,world,app,read:()=>view,emit:(...args)=>ctx.eventSource.emit(...args),
        ask:async(text,type='normal',dry=false,opts={})=>{
            await ctx.eventSource.emit('GENERATION_AFTER_COMMANDS',type,opts,dry);
            await ctx.add(text,true);
        }};
};
const goal='我想找个能坐下晾信、又方便留意来船的地方。';
const plain='今晚我只想继续聊天。';
const ambiguous='我想找个适合听说书人讲故事的地方。';
const answer=(goals,ids=[])=>JSON.stringify({需要:goals,优先:ids});

test('按当轮目标改变搜索范围，局部结果够用时不会扩大，库和位置不动',async()=>{
    const {ctx,app,read,world}=await make();
    const untouched=JSON.stringify(world);
    assert.equal(read().planning.extendedTo,0);
    await ctx.add('我想去江对面。',true);
    assert.equal(read().planning.extendedTo,3000);
    assert.match(ctx.prompt,/北约1.9公里 · 青竹渡/);
    assert.match(ctx.prompt,/春渡桥已封闭.*禁止通行/);
    assert.doesNotMatch(ctx.prompt,/接头人|秘密|隐沙渡|幽冥岛/);
    assert.equal(read().point.id,'here');
    await ctx.add('先聊聊。');
    await ctx.add('不用过河，先找药房。',true);
    assert.equal(read().planning.extendedTo,0);assert.equal(read().selected[0].id,'shop');
    assert.doesNotMatch(ctx.prompt,/青竹渡/);
    assert.equal(JSON.stringify(world),untouched);
    app.dispose();
});

test('复合需求比较地点之间的距离，不把两个分别离玩家近的点强行配对',async()=>{
    const {ctx,app,read,world}=await make();
    await ctx.add(goal,true);
    assert.deepEqual(read().selected.slice(0,2).map(p=>p.id),['tea','ferry']);
    assert.match(ctx.prompt,/栖霞茶楼距青竹渡直线约60米，遮雨及视野待核/);
    const tea=world.places.find(p=>p.id==='tea');
    tea.x=.79;tea.y=.54;app.set('count',6);
    assert.doesNotMatch(ctx.prompt,/距青竹渡直线约60米/);
    app.set('maxRange',1000);assert.doesNotMatch(ctx.prompt,/青竹渡|栖霞茶楼/);
    app.dispose();
});

test('扩查不穿透探索遮罩，未知比例不造公里数，关闭自动筛选保留基础范围',async()=>{
    const {ctx,app,read,world}=await make();
    await ctx.add(goal,true);
    app.set('fog',true);assert.doesNotMatch(ctx.prompt,/青竹渡|隐沙渡|栖霞茶楼/);
    app.set('fog',false);app.set('adapt',false);assert.equal(read().planning.extendedTo,0);assert.doesNotMatch(ctx.prompt,/青竹渡/);
    app.set('adapt',true);app.set('maxRange',0);assert.doesNotMatch(ctx.prompt,/青竹渡/);
    app.set('maxRange',10000);world.widthKm=null;app.set('count',6);
    assert.doesNotMatch(ctx.prompt,/青竹渡|公里/);
    app.set('range',1);assert.match(ctx.prompt,/青竹渡/);assert.match(ctx.prompt,/图宽/);
    assert.doesNotMatch(ctx.prompt,/公里|隐沙渡/);
    app.dispose();
});

test('明问远处特定高地，紧预算保留方向距离、高差和过路限制，闲聊不截断地理回答',async()=>{
    const {ctx,app,read}=await make();
    await ctx.add('栖云峰在哪边，距这里多远？海拔差多少？',true);
    assert.equal(read().selected[0].id,'high');
    for(const limit of [120,150,200,240,300,400,500]){
        app.set('budget',limit);assert.ok(ctx.prompt.length<=limit);
        assert.match(ctx.prompt,/栖云峰.*东.*3.5公里/);
        assert.match(ctx.prompt,/春渡桥已封闭/);
        if(limit>=150)assert.match(ctx.prompt,/高305米/);
    }
    app.set('budget',240);await ctx.add(plain,true);
    assert.ok(ctx.prompt.length<=128);assert.doesNotMatch(ctx.prompt,/栖云峰/);
    assert.match(ctx.prompt,/春渡桥已封闭/);app.dispose();
});

test('分类控制只选择需要提供的附近地点，地图及其显示不受影响',async()=>{
    const {ctx,app,read}=await make();app.set('range',1);
    await ctx.add(goal,true);const n=read().visible.length;
    app.set('sendTransport',false);
    assert.doesNotMatch(ctx.prompt,/青竹渡|春渡桥/);
    app.set('sendCulture',false);assert.doesNotMatch(ctx.prompt,/栖霞茶楼|白鹤药房/);
    assert.equal(read().selected.length,1);assert.equal(read().selected[0].id,'high');
    app.set('sendNature',false);assert.equal(read().selected.length,0);
    assert.equal(read().visible.length,n);assert.equal(read().point.id,'here');
    app.dispose();
});

test('同名带渡字的桥不当成轮渡，明确拒绝、旧事和同伴行动不当成本轮意图',()=>{
    assert.equal(isFerry({name:'外白渡桥',kind:'交通',type:'bridge'}),false);
    assert.equal(isFerry({name:'晚风渡'}),true);
    assert.equal(neededRange(planFor('去江对岸'),[{name:'外白渡桥'}],500,3000),3000);
    assert.deepEqual(planFor('去过河，而不是买药。').goals,['过河']);
    assert.deepEqual(planFor('已经过桥了，今天想找个地方吃饭。').goals,['餐饮']);
    assert.deepEqual(planFor('同伴去买药，我想去咖啡店。').goals,['咖啡']);
    assert.deepEqual(planFor([{is_user:true,mes:'附近哪有药店？'},{mes:'药房在西边。'},{is_user:true,mes:'再看看别的'}]).goals,['药房']);
    assert.deepEqual(planFor([{is_user:true,mes:'我要买药'},{mes:'去药房吗？'},{is_user:true,mes:plain}]).goals,[]);
});

test('目的对应上限为一、三、十、三十公里，已有可用类别和用户上限优先',()=>{
    for(const [q,r] of [['找咖啡',1000],['我要买药',3000],['我要去医院',10000],['去机场',30000]]){
        const plan=planFor(q);assert.equal(neededRange(plan,[],500,30000),r);
        assert.ok(surveyTags(plan).length>0&&surveyTags(plan).length<=16);
        assert.equal(neededRange(plan,[],500,1000),1000);
    }
    assert.equal(neededRange(planFor('买药'),[{name:'回春药房'}],500,30000),500);
    assert.equal(neededRange(planFor('去机场'),[],10000,3000),10000);
});

test('同一轮发送前只分析一次，前置请求不包含历史、隐藏点、地点说明、内部变量、坐标或主预设',async()=>{
    const ctx=host(),calls=[];
    profile(ctx,async(payload,opts,extract,signal)=>{
        calls.push(payload);assert.equal(extract,true);assert.equal(signal.aborted,false);
        const o=JSON.parse(payload.messages[1].content);
        return {content:answer(['人群'],[o.候选.find(v=>v[1]==='栖霞茶楼')[0]])};
    });
    const {app,ask,emit,read}=await make({ctx});
    app.configurePlanner('flash');
    await ctx.add('上一轮未公开的故事。');
    await ask(ambiguous+'<UpdateVariable>绝不发送</UpdateVariable>');
    await emit('MESSAGE_SENT',1);
    assert.equal(calls.length,1);
    const p=calls[0];assert.equal(p.model,'deepseek-flash');assert.equal(p.messages.length,2);assert.equal(p.messages[0].content,PLAN_RULE);
    assert.equal(p.stream,false);assert.equal(p.include_reasoning,false);assert.equal(p.max_tokens,320);
    const payload=JSON.parse(p.messages[1].content);
    assert.deepEqual(Object.keys(payload),['玩家输入','候选']);assert.equal(payload.玩家输入,ambiguous.normalize('NFKC'));
    assert.ok(payload.候选.every(p=>p.length===3&&Number.isInteger(p[0])));
    assert.doesNotMatch(JSON.stringify(p),/上一轮|未公开|绝不发送|云水谷地|隐沙渡|幽冥岛|接头人|stat_data|19\.0|3\.9|data:image/);
    assert.equal(read().selected[0].id,'tea');assert.match(ctx.prompt,/栖霞茶楼/);
    assert.match(read().planning.note,/已核对/);assert.doesNotMatch(ctx.prompt,/已核对|查找条件/);
    assert.doesNotMatch(JSON.stringify(ctx.chatMetadata),/flash|analysis|本轮输入/);
    await ask(plain);assert.equal(calls.length,1);assert.equal(read().planning.note,'');assert.doesNotMatch(ctx.prompt,/栖霞茶楼/);
    app.dispose();
});

test('默认关闭，干跑、安静请求、续写、自动触发、重抽和重发事件不重复调用模型',async()=>{
    let calls=0;const ctx=host();profile(ctx,async()=>{calls++;return {content:answer(['人群'])}});
    const {app,ask,emit,read}=await make({ctx});
    await ask(ambiguous);assert.equal(calls,0);
    app.configurePlanner('flash');
    for(const type of ['quiet','impersonate','continue','regenerate','swipe'])await ask(ambiguous,type);
    await ask(ambiguous,'normal',true);await ask(ambiguous,'normal',false,{automatic_trigger:true});
    await ask(ambiguous,'normal',false,{quiet_prompt:'隐式'});
    assert.equal(calls,0);
    await ask(ambiguous);await emit('MESSAGE_SENT',ctx.chat.length-1);assert.equal(calls,1);
    await ctx.change('next');assert.equal(read().planning.source,'');
    await ctx.change('A');assert.equal(read().planning.source,'');
    app.configurePlanner('flash');app.set('adapt',false);
    assert.equal(read().planning.source,'');app.dispose();
});

test('前置分析与事后补解析独立授权，连接配置固定两条消息且不带预设',async()=>{
    const ctx=host(),calls=[];
    ctx.ConnectionManagerRequestService={
        getSupportedProfiles:()=>[{id:'one',name:'测试',model:'other'}],validateProfile:()=>({selected:'openai'}),
        sendRequest:async(...args)=>{calls.push(args);return {content:answer(['人群'])}},
    };
    const {app,ask,read}=await make({ctx});
    app.configurePlanner('profile:one');
    await ask(ambiguous);
    assert.equal(read().analysis.mode,'off');
    assert.equal(calls.length,1);
    const [id,msgs,limit,opts]=calls[0];
    assert.equal(id,'one');assert.equal(msgs.length,2);assert.equal(limit,320);
    assert.equal(opts.includePreset,false);assert.equal(opts.includeInstruct,false);assert.equal(opts.stream,false);
    app.configurePlanner('');app.set('updates',true);app.analysis('profile:one','manual');
    await ask(ambiguous);assert.equal(calls.length,1);
    app.dispose();
});

test('即使导入聊天带有伪造的云端开关，也不能授权外发。切换连接后不能悄悄替换模型',async()=>{
    const ctx=host();ctx.chatMetadata[KEY]={enabled:true,planningSource:'flash',planning:{source:'flash'}};
    let calls=0;profile(ctx,async()=>{calls++;return {content:answer(['住宿'])}});
    const {app,ask,read}=await make({ctx});
    await ask(ambiguous);assert.equal(calls,0);assert.equal(read().planning.source,'');
    app.configurePlanner('flash');ctx.chatCompletionSettings.chat_completion_source='other';
    await ask(ambiguous);assert.equal(calls,0);assert.match(read().planning.note,/使用本地/);app.dispose();
});

test('云端回应越界、夹带坐标或地点、重复地点编号歧义、违背排除条件均不能改位置',()=>{
    const local=planFor('不想买药，能不能找个吃饭的地方？');
    const candidates=[{name:'甲药店'},{name:'乙餐厅'},{name:'乙餐厅'}];
    for(const invalid of ['{}','null','我来续写',answer(['飞升'],[1]),answer(['餐饮'],[4]),answer([],[-1]),answer([],[1.5]),answer([],['1']),
        '{"需要":[],"优先":[2],"坐标":[31,121]}','{"需要":["餐饮"],"优先":[1],"位置":"谷口"}',answer([],Array(5).fill(1))]){
        assert.equal(readPlan(invalid,candidates,local),null,invalid);
    }
    const plan=readPlan(answer(['药房','住宿'],[1,2]),candidates,local);
    assert.deepEqual(plan.picks,[]);assert.ok(!plan.goals.includes('药房'));assert.ok(plan.goals.includes('餐饮'));
});

test('前置请求在地图、位置、聊天、编辑、撤回、用户取消和停用后不再产生任何影响',async()=>{
    for(const op of ['map','location','chat','edit','delete','stop','disable','dispose']){
        const ctx=host();let end,signal,begin;
        const started=new Promise(r=>begin=r);
        profile(ctx,async(_,opts,extract,s)=>{signal=s;begin();return new Promise(r=>{end=r})});
        const {app,ask,emit,world,read}=await make({ctx});
        app.configurePlanner('flash');
        const pending=ask(ambiguous);await started;assert.equal(read().planning.busy,true);
        if(op==='map')app.useWorld({...world,id:'world-other'});
        if(op==='location')await app.setPoint(world.places[1]);
        if(op==='chat')await ctx.change('other');
        if(op==='edit'){ctx.chat[0].mes=plain;await emit('MESSAGE_EDITED',0)}
        if(op==='delete'){ctx.chat.pop();await emit('MESSAGE_DELETED',0)}
        if(op==='stop')await emit('GENERATION_STOPPED');
        if(op==='disable')app.set('enabled',false);
        if(op==='dispose')app.dispose();
        assert.equal(signal.aborted,true,op);
        const before=ctx.prompt;end({content:answer(['人群'])});await pending;
        assert.equal(ctx.prompt,before,op);assert.doesNotMatch(ctx.prompt,/已核对/);
        if(op!=='dispose')app.dispose();
    }
});

test('现实图只额外检索一次，按距离和用途拒绝无关点，不污染下一轮或普通缓存',async()=>{
    const calls=[];const far={lat:point.lat+.014,lon:point.lon,name:'惠安药店',kind:'医疗',type:'pharmacy'};
    const provider={
        nearby:async()=>[{lat:point.lat+.001,lon:point.lon,name:'王记面馆',kind:'餐饮'}],
        explore:async(p,r,t)=>{calls.push({p,r,t});return [far,{...far,name:'远处餐厅',type:'restaurant'},{...far,name:'超界药房',lat:31.6}]},
    };
    const {ctx,app,ask,read,emit}=await make({world:null,provider});
    await ask('我要买药。');await emit('MESSAGE_SENT',0);
    assert.equal(calls.length,1);assert.equal(calls[0].r,3000);assert.ok(calls[0].t.includes('amenity:pharmacy'));
    assert.match(ctx.prompt,/惠安药店/);assert.doesNotMatch(ctx.prompt,/远处餐厅|超界药房/);
    assert.equal(read().radius,500);assert.equal(read().point.name,point.name);
    assert.doesNotMatch(JSON.stringify(ctx.chatMetadata),/惠安药店/);
    await ask('我想吃面。');assert.equal(calls.length,1);
    assert.doesNotMatch(ctx.prompt,/惠安药店/);assert.equal(read().planning.extendedTo,0);app.dispose();
});

test('地图服务只收坐标、范围和固定分类，查询不含玩家正文、昵称或地名，失败保留近处',async()=>{
    let u,opts;
    const provider=createProvider(async(url,o)=>{u=new URL(url);opts=o;return new Response(JSON.stringify({features:[]}))});
    const {ctx,ask,read,app}=await make({world:null,provider:{nearby:async()=>[],explore:provider.explore}});
    await ask('只属于角色的暗号XYZ，我想去医院。');
    assert.deepEqual([...new Set(u.searchParams.keys())],['lat','lon','radius','limit','osm_tag']);
    assert.equal(u.searchParams.get('radius'),'10');assert.equal(u.searchParams.get('limit'),'40');assert.equal(opts.credentials,'omit');
    assert.equal(opts.referrerPolicy,'no-referrer');assert.doesNotMatch(decodeURIComponent(u.href),/南星|XYZ|钟楼|医院/);
    assert.match(read().planning.note,/暂未找到/);assert.match(ctx.prompt,/钟楼广场/);app.dispose();
});

test('同一桥梁有景点和桥体两枚近邻点时均保留交叉水系，不串到同名远点或并行桥',()=>{
    const geom=sceneGeometry(point,1000);
    geom.add('waterway',{class:'river',name:'北河'},[[{x:-200,y:-110},{x:500,y:-110}]],2);
    geom.add('transportation',{brunnel:'bridge',class:'primary'},[[{x:0,y:-70},{x:0,y:-170}]],2);
    const pts=[{...point,name:'春渡桥',lat:point.lat+.001},{...point,name:'春渡桥',type:'bridge',lat:point.lat+.001006},
        {...point,name:'春渡桥',lat:point.lat+.001,lon:point.lon+.003}];
    const r=geom.relate(pts);
    for(const pin of pts.slice(0,2))assert.equal(r[coordinateKey(pin)].spans,'北河');
    assert.equal(r[coordinateKey(pts[2])]?.spans,undefined);
    const amb=geom.relate([...pts,{...pts[0],name:'夏桥',lon:point.lon+.00002}]);
    assert.equal(amb[coordinateKey(pts[0])]?.spans,undefined);
    const other=relationText({spans:'北河'});
    assert.match(other,/桥位跨北河.*通行须核实/);assert.equal(relationText({spans:'北河'},{infoWater:false}),'');
});

test('近处缺失才扩查，手动禁用后连失败重试也不再发起，网络故障退回本地线索',async()=>{
    const cafe={...point,name:'小城咖啡',type:'cafe',kind:'餐饮',lat:point.lat+.001};
    let count=0;
    const provider={nearby:async()=>[cafe],explore:async()=>{count++;throw Error('offline')}};
    const {ctx,app,read,ask}=await make({world:null,provider});
    await ask('附近有咖啡吗？');assert.equal(count,0);
    await ask('我得去机场。');assert.equal(count,1);assert.match(read().planning.note,/未完成/);
    assert.match(ctx.prompt,/小城咖啡/);
    app.set('maxRange',0);await ask('再找个医院。');assert.equal(count,1);
    app.set('maxRange',3000);app.set('adapt',false);await ask('机场在哪儿？');assert.equal(count,1);
    app.dispose();
});

test('地名冲突时保留三个独立概念，不因 MVU 编造的地名联网或计入足迹',async()=>{
    const {ctx,world,app,read,ask,emit}=await make();
    app.set('updates',true);
    const m={mes:marker('栖霞茶楼','南星已经走进栖霞茶楼。'),is_user:false,variables:[{stat_data:{环境:{地点:'月神客栈'}}}]};
    ctx.chat.push(m);await emit('MESSAGE_RECEIVED',0);assert.equal(read().point.name,'栖霞茶楼');
    await app.setPoint(world.places[0]);const saved=structuredClone(m);
    await ask('我想过河。');const count=read().journey.stops.length;
    for(const budget of [120,150,200,240,300,400,500]){
        app.set('budget',budget);
        assert.match(ctx.prompt,/地图参照：银阁/);
        assert.match(ctx.prompt,/卡片地名：月神客栈/);assert.match(ctx.prompt,/正文场景：栖霞茶楼/);
        assert.match(ctx.prompt,/春渡桥已封闭/);
        assert.doesNotMatch(ctx.prompt,/当前位置：|正确|错误|优先|虚构|卡片有误|来源|剧情备注/);
        assert.ok(ctx.prompt.length<=budget,ctx.prompt);
    }
    assert.equal(read().journey.stops.length,count);assert.deepEqual(ctx.chat[0],saved);
    const change=world.places.find(p=>p.id==='ferry');
    await app.setPoint(change);app.set('locked',true);
    await ctx.add('南星抵达栖云峰。');
    assert.equal(read().point.id,'ferry');assert.match(ctx.prompt,/地图参照：青竹渡/);app.dispose();
});

test('独立参照不被卡片变量拖走，未知地名原样区分，隐藏点及其别名不可泄露',async()=>{
    const {ctx,app,read,emit}=await make();app.set('updates',true);
    const msg={mes:'南星停在原地。',variables:[{stat_data:{玩家:{地点:'月影号客轮'}}}]};
    ctx.chat.push(msg);await emit('MESSAGE_RECEIVED',0);
    assert.match(ctx.prompt,/卡片地名：月影号客轮/);assert.equal(read().point.id,'here');assert.equal(read().awaiting,'');
    for(const loc of ['隐沙渡','幽冥岛']){
        msg.variables[0].stat_data.玩家.地点=loc;await emit('MESSAGE_UPDATED',0);
        assert.doesNotMatch(ctx.prompt,/隐沙渡|幽冥岛|月影号客轮/);
    }
    assert.equal(read().journey.stops.length,1);app.dispose();
});

test('就地明确封闭后，更换参照点仍保留具体桥名和完整条件，不能把相对方向搬到新地点',async()=>{
    const {ctx,app,read,world}=await make();app.set('range',1);
    await app.setPoint(world.places[2]);await ctx.add('春渡桥在哪里，桥还能走吗？',true);
    assert.match(ctx.prompt,/春渡桥已封闭.*禁止通行/);assert.doesNotMatch(ctx.prompt,/东侧春渡桥/);
    assert.match(ctx.prompt,/春渡桥.*南/);
    assert.ok(!read().point.note.includes('春渡桥'));assert.match(world.places[0].note,/东侧春渡桥/);
    app.set('sendTransport',false);assert.doesNotMatch(ctx.prompt,/春渡桥/);app.dispose();
});

const fact=(text,status='中断',quote=text,name='外白渡桥',source='亲见')=>validateRecord(text,JSON.stringify({位置:'原地',依据:'',变化:[
    {地点:name,状态:status,来源:source,依据:quote},
]})).items;
test('桥附近的爆炸、否定、假设、旧事、炸毁别处和单人通过都不证明桥梁中断或公共通行',()=>{
    for(const text of ['外白渡桥桥边的商店发生爆炸。','外白渡桥没有被炸毁。','外白渡桥附近爆炸，桥面完好。',
        '如果外白渡桥被炸毁，车就过不去了。','据说昨天外白渡桥被炸毁。','外白渡桥边上的仓库被炸毁。',
        '外白渡桥附近的另一座桥炸毁了。','外白渡桥的栏杆断了。','外白渡桥上有一辆卡车被炸毁。',
        '外白渡桥仍然完好，旁边的西桥被炸毁了。','外白渡桥断了半边，只能步行。','外白渡桥禁止车辆通行。','他们准备炸毁外白渡桥。']){
        assert.deepEqual(fact(text),[],text);
    }
    assert.deepEqual(fact('外白渡桥被炸毁的说法是假的。','中断','外白渡桥被炸毁'),[]);
    assert.deepEqual(fact('南星走过了外白渡桥。','通行'),[]);
    assert.equal(fact('外白渡桥的桥面已经坍塌。').length,1);
    assert.equal(fact('外白渡桥封闭了。','中断')[0].name,'外白渡桥');
    assert.equal(fact('外白渡桥已经恢复通行。','通行').length,1);
    assert.equal(fact('外白渡桥只许步行。','受限').length,1);
});

test('真实长篇中的句末标点偏差可以恢复，篡改词语、截断否认与捏造整座渡口坍塌仍拦截',()=>{
    const prose='渡口不大，青桐渡的木栈桥塌了半边，只剩几根歪桩，桩上缠着旧缆绳。';
    const quote='青桐渡的木栈桥塌了半边，只剩几根歪桩。';
    const found=fact(prose,'受限',quote,'青桐渡');
    assert.equal(found.length,1);assert.equal(found[0].quote,quote.slice(0,-1));
    assert.deepEqual(fact(prose,'中断',quote,'青桐渡'),[]);
    assert.deepEqual(fact(prose,'受限',quote.replace('半边','一半'),'青桐渡'),[]);
    assert.deepEqual(fact('外白渡桥封闭只是个谣言。','中断','外白渡桥封闭。'),[]);
    assert.deepEqual(fact('南星跨进鹿鸣哨的矮石屋，把信递到守哨人手里。','通行','南星跨进鹿鸣哨的矮石屋，把信递到守哨人手里。','鹿鸣哨'),[]);
});

test('桥名、渡口和明确的水系关系在 120 到 500 字期间保持，线段跨水不推断通行',async()=>{
    const bridge={...point,name:'春渡桥',type:'bridge',kind:'交通',lat:point.lat+.001};
    const ferry={...point,name:'北岸渡口',type:'ferry_terminal',kind:'交通',lon:point.lon+.014};
    const lines=[{name:'东江',kind:'watercourse',text:'东江水道线',distance:230,direction:'东',axis:'南北'}];
    const provider={nearby:async()=>[bridge],explore:async()=>[ferry],
        environment:async()=>({lines,relate:()=>({[coordinateKey(bridge)]:{spans:'西河'}})})};
    const {ctx,read,app,ask}=await make({world:null,provider});
    await ask('我想去东江对岸。');
    for(const limit of [120,150,200,240,300,400,500]){
        app.set('budget',limit);assert.ok(ctx.prompt.length<=limit);
        assert.match(ctx.prompt,/北岸渡口/);
        if(limit>=150){assert.match(ctx.prompt,/桥位跨西河/);assert.match(ctx.prompt,/通行须核实/)}
        assert.doesNotMatch(ctx.prompt,/桥位跨东江|直接过桥|可乘船/);
    }
    assert.equal(read().planning.extendedTo,3000);app.dispose();
});

test('云端找出本地没认出的需求仍以实际地图为限，解读出错保留本地命中的复合目标',async()=>{
    const ctx=host(),w=map(),controller=new AbortController();let result;
    profile(ctx,async()=>({content:result}));
    const opts={point:w.places[0],world:w,places:[],visible:w.places.filter(p=>!p.hidden),story:ambiguous,source:'flash',settings:options};
    result=answer([], [1]);
    let turn=await planTurn(ctx,{},opts,controller.signal);
    assert.ok(turn.plan.picks.length===1);
    result=answer(['人群'],[999]);opts.story=goal;
    turn=await planTurn(ctx,{},opts,controller.signal);assert.match(turn.cloud,/未通过/);
    assert.deepEqual(selectContext({...opts,turn}).selected.slice(0,2).map(p=>p.name),['栖霞茶楼','青竹渡']);
    const s=summary(point,[],120);assert.ok(s.includes(point.name));
    assert.ok(relative(point,point).distance===0);
});

test('正常发送与酒馆预估长度的干跑交错时，筛选仍执行一次，干跑本身不能授权',async()=>{
    const ctx=host();let requests=0;
    profile(ctx,async()=>{requests++;return {content:answer(['人群'])}});
    const {app,emit}=await make({ctx});app.configurePlanner('flash');
    await emit('GENERATION_AFTER_COMMANDS','normal',{},true);
    await ctx.add(ambiguous,true);assert.equal(requests,0);
    await emit('GENERATION_AFTER_COMMANDS','normal',{},false);
    await emit('GENERATION_AFTER_COMMANDS','normal',{},true);
    await ctx.add(ambiguous,true);await emit('MESSAGE_SENT',1);
    assert.equal(requests,1);app.dispose();
});
