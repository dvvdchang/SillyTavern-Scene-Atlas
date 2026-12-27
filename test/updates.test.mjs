import {test} from 'node:test';
import assert from 'node:assert/strict';
import {host} from './host.js';
import {KEY,session} from '../session.js';
import {worldData} from '../world.js';
import {readSceneTag,hideSceneTag,TAG_RULE,prepareScenePrompt} from '../scene-tag.js';
import {changeSet,UPDATE_RULE} from '../updates.js';

const mark=(body,position='原地',proof='',changes=[])=>body+'\n<SceneAtlas>'+JSON.stringify({位置:position,依据:proof,变化:changes})+'</SceneAtlas>';
const item=(地点,状态,依据,来源='亲见')=>({地点,状态,来源,依据});
const broken=item('榆木桥','中断','榆木桥的桥面已经坍塌');
const open=item('榆木桥','通行','榆木桥修好通车了');
const rumour=item('青桐渡','中断','青桐渡停航了','传闻');
const discovery=item('琉璃驿','发现','琉璃驿的招牌露了出来');
const news=(...items)=>mark('日落前。'+items.map(x=>x.依据+'。').join(''),'原地','',items);
const footer='\n<UpdateVariable>\n<JSONPatch>[{"op":"replace","path":"/世界/天气","value":"晴"}]</JSONPatch>\n</UpdateVariable>\n<StatusPlaceHolderImpl/>';
const tick=()=>new Promise(r=>setTimeout(r,0));

function chart(id='world-delta'){
    return worldData({id,name:'雾川郡',width:2000,height:1400,widthKm:25,places:[
        {id:'post',name:'雾川驿',x:.23,y:.45,kind:'住宿',note:'榆木桥可通行。雨季需沿岸绕行。'},
        {id:'ford',name:'青桐渡',x:.23,y:.36,kind:'渡口'},
        {id:'bridge',name:'榆木桥',x:.30,y:.45,kind:'交通',aliases:['老木桥']},
        {id:'fort',name:'鹿鸣哨',x:.35,y:.38,kind:'地标'},
        {id:'secret',name:'暗沙港',x:.8,y:.8,kind:'港口',aliases:['隐藏码头'],hidden:true},
    ]});
}
async function setup({world=chart(),ctx=host(),mode=true}={}){
    ctx.name1='南星';const requests=[];let view;
    const provider={clear(){},search:async name=>{requests.push(name);return[]},
        nearby:async()=>[{name:'榆木桥',lat:31.001,lon:121,kind:'交通'},{name:'青桐渡',lat:31.002,lon:121,kind:'交通'}]};
    const app=session(()=>ctx,provider,s=>view=s,{get:async id=>id===world?.id?world:null});
    await tick();
    if(!view.point){
        if(world){app.useWorld(world);await app.setPoint(world.places[0])}
        else {await app.set('enabled',true);await app.setPoint({name:'雾川驿',lat:31,lon:121})}
    }
    if(mode)app.set('updates',true);
    const send=async(type='normal',messages=[{role:'user',content:'接着走。'}])=>{
        const data={chat:messages,dryRun:false};
        await ctx.eventSource.emit('GENERATION_AFTER_COMMANDS',type,{},false);
        await ctx.eventSource.emit('CHAT_COMPLETION_PROMPT_READY',data);
        return data.chat;
    };
    return {ctx,app,world,requests,read:()=>view,send};
}

test('同轮地理更新默认关闭，启用后只请求一个末行，旧模式、安静请求和手动锁定独立',async()=>{
    const {ctx,app,send,read}=await setup({mode:false});
    assert.equal(read().updates,false);assert.equal((await send()).length,1);
    app.set('marker',true);assert.equal((await send()).at(-1).content,TAG_RULE);
    app.set('updates',true);const req=await send();assert.equal(req.length,2);assert.equal(req[1].content,UPDATE_RULE);
    prepareScenePrompt({chat:req},UPDATE_RULE);assert.equal(req.length,2);
    assert.equal(read().markerRule,UPDATE_RULE);assert.equal(read().marker,true);
    for(const type of ['quiet','impersonate'])assert.equal((await send(type)).length,1);
    app.set('locked',true);assert.equal((await send()).length,1);await ctx.add(news(broken));
    assert.equal(read().reports.length,0);
    app.set('locked',false);app.set('updates',false);assert.equal((await send()).at(-1).content,TAG_RULE);
    app.set('marker',false);assert.equal((await send()).length,1);app.dispose();
});

test('与卡片变量块和状态栏占位兼容，只隐藏自己的数据，保留原文、用户消息与预填',async()=>{
    const {ctx,app,send}=await setup();
    const source=news(broken),full=source+footer;
    const expected=source.split('\n')[0]+footer;
    assert.equal(changeSet({mes:full}).items.length,1);
    assert.equal(hideSceneTag(full),expected);
    assert.equal(hideSceneTag('正文'+footer+source.slice(source.indexOf('\n'))),'正文'+footer);
    assert.equal(hideSceneTag('正文\n<SceneAtlas>{"位置":"原',true),'正文');
    assert.equal(readSceneTag({mes:'正文\n<SceneLocation>雾川驿</SceneLocation>'+footer}),'雾川驿');
    const original=Object.freeze({role:'assistant',content:full});
    const arr=[{role:'user',content:full},original,{role:'assistant',content:[{type:'text',text:full}]},{role:'assistant',content:'预填'}];
    const sent=await send('normal',arr);
    assert.equal(sent[0].content,full);assert.equal(sent[1].content,expected);assert.equal(sent[2].content[0].text,expected);
    assert.equal(sent.at(-1).content,'预填');assert.equal(original.content,full);assert.equal(ctx.messageFormatter.render(full),expected);
    assert.equal(ctx.messageFormatter.render(full,{isUser:true}),full);assert.equal(ctx.messageFormatter.render(full,{isReasoning:true}),full);
    app.dispose();assert.equal(ctx.messageFormatter.render(full),full);
});

test('玩家最终位置、亲见、传闻和发现按本轮更新，不改地图包，不伪造到访或坐标',async()=>{
    const {app,ctx,world,requests,read}=await setup();const initial=JSON.stringify(world);
    await ctx.add('我现在和江晏一起去鹿鸣哨。',true);
    const proof='南星把信递给了守卫';
    await ctx.add(mark('榆木桥的桥面已经坍塌。有人说青桐渡停航了。琉璃驿的招牌露了出来。鹿鸣哨门口，'+proof+'。','鹿鸣哨',proof,[broken,rumour,discovery]));
    assert.equal(read().point.name,'鹿鸣哨');assert.equal(read().journey.stops.length,2);assert.equal(read().reports.length,3);
    assert.match(ctx.prompt,/榆木桥（中断）/);assert.match(ctx.prompt,/青桐渡（通行待核）/);
    assert.doesNotMatch(ctx.prompt,/亲见|传闻|情报来源|青桐渡（中断）/);
    assert.equal(read().reports.find(r=>r.name==='青桐渡').source,'传闻');
    assert.equal(read().reports.find(r=>r.name==='琉璃驿').mapped,false);
    assert.equal(JSON.stringify(world),initial);assert.deepEqual(requests,[]);assert.ok(ctx.prompt.length<=240);
    await ctx.eventSource.emit('MESSAGE_RECEIVED',1);await ctx.eventSource.emit('MESSAGE_UPDATED',1);
    assert.equal(read().reports.length,3);assert.equal(read().journey.stops.length,2);
    app.dispose();
});

test('多次变更以最近亲见为准，传闻不推翻亲见，忽略、撤销与重载可恢复',async()=>{
    const {ctx,app,read,world}=await setup();
    await ctx.add(news(broken));
    assert.match(ctx.prompt,/榆木桥（中断）/);assert.doesNotMatch(ctx.prompt,/榆木桥可通行/);
    assert.match(ctx.prompt,/雨季需沿岸绕行/);
    await ctx.add(news({...open,来源:'传闻'}));
    assert.match(ctx.prompt,/榆木桥（中断，现况待核）/);assert.doesNotMatch(ctx.prompt,/榆木桥（通行）/);
    assert.deepEqual(read().reports.map(r=>r.source),['传闻','亲见']);
    await ctx.add(news(open));assert.equal(read().reports.length,1);
    assert.match(ctx.prompt,/榆木桥（通行）/);assert.doesNotMatch(ctx.prompt,/中断/);
    const latest=read().reports[0];app.toggleReport(latest);
    assert.match(ctx.prompt,/榆木桥（中断，现况待核）/);assert.ok(read().reports[0].ignored);
    assert.doesNotMatch(JSON.stringify(ctx.chatMetadata),/桥面已经坍塌|修好通车了/);
    const saved=JSON.parse(JSON.stringify(ctx.chatMetadata));
    app.dispose();ctx.chatMetadata=saved;
    const other=await setup({ctx,world,mode:false});assert.ok(other.read().reports[0].ignored);
    other.app.toggleReport(other.read().reports[0]);assert.match(ctx.prompt,/榆木桥（通行）/);
    ctx.chat.pop();await ctx.eventSource.emit('MESSAGE_DELETED',ctx.chat.length);
    assert.match(ctx.prompt,/榆木桥（中断，现况待核）/);other.app.dispose();
});

test('消息重抽和编辑逐版本恢复，未激活的分支不出现在模型背景中',async()=>{
    const {ctx,app,read}=await setup();
    const swap=async(i,mes,swipe_id=0,type='MESSAGE_SWIPED')=>{
        ctx.chat[i]={...ctx.chat[i],mes,swipe_id};await ctx.eventSource.emit(type,i);await tick();
    };
    const first=mark('鹿鸣哨前，南星接过信。榆木桥的桥面已经坍塌。','鹿鸣哨','南星接过信',[broken]);
    await ctx.add(first);assert.equal(read().point.id,'fort');assert.equal(read().reports.length,1);
    await swap(0,news(open),1);assert.equal(read().point.id,'post');assert.equal(read().reports[0].status,'通行');
    await swap(0,first);assert.equal(read().point.id,'fort');assert.equal(read().reports[0].status,'中断');
    await ctx.add('天色晚了。',true);
    await swap(0,'没有任何变化。',0,'MESSAGE_EDITED');assert.equal(read().reports.length,0);assert.doesNotMatch(ctx.prompt,/【地理变化】/);
    await swap(0,news(rumour),0,'MESSAGE_UPDATED');assert.equal(read().reports.length,1);assert.match(ctx.prompt,/青桐渡（通行待核）/);
    app.clear();assert.equal(read().reports.length,0);assert.equal(ctx.prompt,'');app.dispose();
});

test('不越过聊天、地图、隐藏点、开关和预算边界，切换后正确恢复',async()=>{
    const {ctx,world,app,read}=await setup();
    const leak=item('暗沙港','危险','暗沙港火光冲天');
    await ctx.add(news(broken,leak,discovery));
    assert.doesNotMatch(ctx.prompt,/暗沙港/);assert.equal(read().reports.length,2);
    await ctx.add(news(item('榆木桥','受限','榆木桥到隐藏码头只许骑马')));
    assert.doesNotMatch(JSON.stringify(read().reports),/隐藏码头|暗沙港/);
    for(const n of [120,150,200,240,300,400,500]) {
        app.set('budget',n);assert.ok(ctx.prompt.length<=n,ctx.prompt);assert.match(ctx.prompt,/当前位置：雾川驿/);
        assert.match(ctx.prompt,/榆木桥（中断）/);
    }
    app.set('sendEnvironment',false);assert.doesNotMatch(ctx.prompt,/【地理变化】|亲见|传闻/);
    app.set('sendEnvironment',true);app.set('updates',false);
    assert.equal(read().reports.length,0);assert.doesNotMatch(ctx.prompt,/【地理变化】/);
    app.set('updates',true);assert.equal(read().reports.length,2);
    app.useWorld(chart('world-other'));await app.setPoint(world.places[0]);assert.equal(read().reports.length,0);
    app.useWorld(world);assert.equal(read().reports.length,2);
    await ctx.change('B');assert.equal(ctx.prompt,'');assert.equal(read().reports.length,0);
    await ctx.change('A');await tick();assert.equal(read().reports.length,2);app.dispose();
});

test('单独的 MVU 地名不覆盖手选参照，地理变化仍可读取，原卡字段、原回复和变量更新块不动',async()=>{
    const {ctx,app,read}=await setup();
    const mes=mark('鹿鸣哨的卫兵目送南星远去。榆木桥的桥面已经坍塌。','鹿鸣哨','卫兵目送南星远去',[broken])+footer;
    const message={mes,is_user:false,swipe_id:0,variables:[{stat_data:{玩家:{当前位置:['青桐渡','注释']}}}]};
    ctx.chat.push(message);const copy=JSON.stringify(message);
    await ctx.eventSource.emit('MESSAGE_RECEIVED',0);
    assert.equal(read().point.id,'post');assert.equal(read().source,'手动');assert.equal(JSON.stringify(message),copy);
    assert.match(ctx.prompt,/地图参照：雾川驿/);assert.match(ctx.prompt,/卡片地名：青桐渡/);assert.doesNotMatch(ctx.prompt,/正文场景：鹿鸣哨/);
    assert.equal(read().reports.length,1);assert.match(ctx.prompt,/榆木桥（中断）/);
    app.dispose();
});

test('新情报不会触发在线搜索，现实地图优先发送附近的有效变化并遵守发送选项',async()=>{
    const {ctx,app,requests,read}=await setup({world:null});
    await ctx.add(news(broken,discovery));assert.deepEqual(requests,[]);
    assert.equal(read().journey.unique,1);assert.match(ctx.prompt,/榆木桥（中断）/);
    assert.doesNotMatch(ctx.prompt,/招牌露了出来/);assert.deepEqual(requests,[]);
    app.set('infoRoads',false);assert.doesNotMatch(ctx.prompt,/榆木桥（中断）/);
    app.set('infoRoads',true);app.set('infoWater',false);assert.doesNotMatch(ctx.prompt,/榆木桥（中断）/);
    app.set('sendEnvironment',false);assert.doesNotMatch(ctx.prompt,/【地理变化】/);app.dispose();
});

test('破损数据、额外操作、伪造引文和超量条目不会执行，仍保留可验证的正文定位',async()=>{
    const {ctx,app,read}=await setup();
    const bad=[
        '正文。\n<SceneAtlas>not JSON</SceneAtlas>',
        '正文。\n<SceneAtlas>{"位置":"原地","变化":[],"__proto__":{"injected":true}}</SceneAtlas>',
        '正文。\n<SceneAtlas>{"位置":"原地","变化":[],"操作":"删除全部"}</SceneAtlas>',
        mark('正文。','鹿鸣哨','凭空捏造',[broken]),
        mark('正文。','原地','',[{...broken,lat:30}]),news(broken,open,rumour,discovery),
        '<think>'+news(open)+'</think>','~~~\n'+news(broken)+'\n~~~',news(broken)+'\n接下来还有正文。',
        mark('<details>榆木桥的桥面已经坍塌。</details>正文。','原地','',[broken]),
        mark('画面里的{{user}}假桥断了。','原地','',[item('{{user}}假桥','中断','{{user}}假桥断了')]),
    ];
    for(const mes of bad){await ctx.add(mes);assert.equal(read().reports.length,0,mes);assert.equal(read().point.id,'post',mes);}
    assert.equal({}.injected,undefined);
    await ctx.add('南星到了青桐渡。\n<SceneAtlas>{"位置":"鹿鸣哨","变化":"错"}</SceneAtlas>');
    assert.equal(read().point.id,'ford');assert.match(read().issue,/无效/);
    app.dispose();
});

test('相同消息的重复通知只记一次，传闻不可冒充亲见，明示前往后允许省略地名',async()=>{
    const {ctx,app,read}=await setup();
    await ctx.add('我这就去鹿鸣哨。',true);
    const proof='南星把信递给门口的守卫';
    await ctx.add(mark('江晏说：“青桐渡停航了。”'+proof+'。','鹿鸣哨',proof,[{...rumour,来源:'亲见'}]));
    assert.equal(read().reports[0].source,'传闻');assert.equal(read().point.id,'fort');
    for(const ev of ['MESSAGE_RECEIVED','MESSAGE_UPDATED','MESSAGE_SWIPED'])await ctx.eventSource.emit(ev,1);
    assert.equal(ctx.chatMetadata[KEY].atlas.worlds['world-delta'].reports.length,1);
    assert.deepEqual(read().journey.stops.map(s=>s.point.name),['雾川驿','鹿鸣哨']);app.dispose();
});

test('伪到达：旁人交信、隔河远望、主角停在原地或旧地点证据不能触发模型报出的错误落点',async()=>{
    for(const [body,proof] of [
        ['江晏走进鹿鸣哨。南星还在雾川驿。','江晏走进鹿鸣哨'],
        ['鹿鸣哨的旗在雨里。南星留在原地没有动。','南星留在原地没有动'],
        ['南星隔河遥望鹿鸣哨。','南星隔河遥望鹿鸣哨'],
        ['鹿鸣哨的哨兵来报信。南星坐在雾川驿。','南星坐在雾川驿'],
        ['南星听说江晏到达了鹿鸣哨。','南星听说江晏到达了鹿鸣哨']
    ]){
        const {ctx,app,read}=await setup();
        await ctx.add(mark(body,'鹿鸣哨',proof));
        assert.equal(read().point.id,'post',body);assert.equal(read().journey.unique,1);app.dispose();
    }
});
test('MVU 迟到的状态栏占位符不抹掉地图变化与玩家的忽略选择',async()=>{
    const {ctx,app,read}=await setup();
    await ctx.add(mark('南星已抵达鹿鸣哨。榆木桥的桥面已经坍塌。','鹿鸣哨','南星已抵达鹿鸣哨',[broken]));
    app.toggleReport(read().reports[0]);assert.equal(read().point.id,'fort');
    ctx.chat[0].mes+='\n\n<StatusPlaceHolderImpl/>';
    await ctx.eventSource.emit('GENERATION_AFTER_COMMANDS','normal',{},false);
    assert.equal(read().point.id,'fort');assert.equal(read().reports.length,1);assert.ok(read().reports[0].ignored);
    await ctx.eventSource.emit('MESSAGE_UPDATED',0);assert.ok(read().reports[0].ignored);
    assert.equal(ctx.chatMetadata[KEY].atlas.worlds['world-delta'].reports.length,1);
    app.dispose();
});
test('迟到的卡片地名与已定位的正文共存，不重写玩家走过的路',async()=>{
    const {ctx,app,read,send}=await setup();await send();
    await ctx.add(mark('南星已抵达鹿鸣哨。榆木桥的桥面已经坍塌。','鹿鸣哨','南星已抵达鹿鸣哨',[broken]));
    assert.equal(read().point.id,'fort');
    ctx.chat[0].variables=[{stat_data:{世界:{当前位置:'青桐渡'}}}];
    await ctx.eventSource.emit('GENERATION_ENDED',1);await tick();
    assert.equal(read().point.id,'fort');assert.deepEqual(read().journey.stops.map(v=>v.point.id),['post','fort']);
    assert.match(ctx.prompt,/地图参照：鹿鸣哨/);assert.match(ctx.prompt,/卡片地名：青桐渡/);
    assert.equal(read().reports.length,1);assert.match(ctx.prompt,/榆木桥/);
    app.dispose();
});

test('整段漏标时按本条回复补记，覆盖旧传闻但不写原文、不造坐标，回退后分支隔离',async()=>{
    const {ctx,app,read,world,requests,send}=await setup();
    await send();
    const rumor=note=>mark('有人说青桐渡停航了。','原地','',[note]);
    await ctx.add(rumor(rumour));
    const original='南星亲眼看见青桐渡已经开船。江晏递来的明信片上印着「月汐港」。';
    await ctx.add(original);const marker=read().reportTarget;
    const before=JSON.stringify(world);
    assert.ok(marker);assert.match(read().issue,/未附/);
    assert.equal(app.addReport(marker,'青桐渡','通行','亲见'),'');
    assert.match(ctx.prompt,/青桐渡（通行）/);assert.doesNotMatch(ctx.prompt,/传闻|亲见|通行待核/);
    assert.equal(app.addReport(marker,'月汐港','发现','亲见'),'');
    assert.equal(read().reports.find(r=>r.name==='月汐港').mapped,false);
    assert.equal(app.addReport(marker,'不存在的地名','发现','亲见').length>0,true);
    assert.ok(app.addReport(marker,'暗沙港','发现','亲见'));
    assert.ok(app.addReport(marker,'月汐港','删除全部','亲见'));
    assert.equal(read().journey.unique,1);assert.equal(JSON.stringify(world),before);assert.deepEqual(requests,[]);
    assert.equal(ctx.chat[1].mes,original);assert.doesNotMatch(JSON.stringify(ctx.chatMetadata),/明信片上印着/);
    ctx.chat[1].swipe_id=1;ctx.chat[1].mes='我们仍在原地。';await ctx.eventSource.emit('MESSAGE_SWIPED',1);
    assert.match(ctx.prompt,/青桐渡（通行待核）/);assert.equal(read().reports.length,1);
    assert.ok(app.addReport(marker,'青桐渡','通行','亲见'));
    ctx.chat[1].swipe_id=0;ctx.chat[1].mes=original;await ctx.eventSource.emit('MESSAGE_SWIPED',1);
    assert.equal(read().reports.filter(r=>r.manual).length,2);
    ctx.chat.pop();await ctx.eventSource.emit('MESSAGE_DELETED',1);assert.match(ctx.prompt,/青桐渡（通行待核）/);
    assert.equal(read().reports.length,1);app.dispose();
});
test('酒馆为新 swipe 分配空槽时，旧回复的文字尚未替换也不能重复入账或泄入重抽请求',async()=>{
    const {app,ctx,read,send}=await setup();
    const mes=mark('鹿鸣哨门前，南星已到。榆木桥的桥面已经坍塌。','鹿鸣哨','南星已到',[broken]);
    await ctx.add(mes);ctx.chat[0].swipes=[mes];ctx.chat[0].swipe_id=1;
    await ctx.eventSource.emit('MESSAGE_SWIPED',0);await send('swipe');
    assert.equal(read().point.id,'post');assert.equal(read().reports.length,0);assert.doesNotMatch(ctx.prompt,/【地理变化】/);
    ctx.chat[0].mes=news(open);ctx.chat[0].swipes.push(ctx.chat[0].mes);
    await ctx.eventSource.emit('MESSAGE_RECEIVED',0);
    assert.deepEqual(read().reports.map(v=>v.status),['通行']);app.dispose();
});

test('同一回合先传言后目击，目击覆盖旧传言，明确相反的原话不采信',async()=>{
    const {ctx,app,read}=await setup();
    const h=item('榆木桥','中断','榆木桥不能过了','传闻');
    await ctx.add(mark('船工说：“榆木桥不能过了。”南星亲眼看见榆木桥修好通车了。','原地','',[h,open]));
    assert.deepEqual(read().reports.map(r=>r.status),['通行']);
    assert.equal(read().reports[0].source,'亲见');
    await ctx.add(news(item('榆木桥','中断','榆木桥已经恢复通行'),item('青桐渡','通行','青桐渡仍然停航')));
    assert.deepEqual(read().reports.map(r=>r.status),['通行']);
    assert.match(read().issue,/跳过/);
    app.dispose();
});
test('截去假设、引语、转述的前缀不能伪造亲见或到达，正文中的普通大括号不影响位置',async()=>{
    const {ctx,app,read}=await setup();
    const text='如果青桐渡停航了，我们就过不去了。听说南星已经抵达鹿鸣哨。';
    await ctx.add(mark(text,'鹿鸣哨','南星已经抵达鹿鸣哨',[{...rumour,来源:'亲见'}]));
    assert.equal(read().reports.length,0);assert.equal(read().point.id,'post');
    await ctx.add(mark('纸上写着{x}。南星已抵达青桐渡。','青桐渡','南星已抵达青桐渡'));
    assert.equal(read().point.id,'ford');app.dispose();
});
test('旧版位置标记在新版模式仍工作，关闭变化时不吸收新情报，切卡不能补记到旧楼',async()=>{
    const {ctx,app,read}=await setup();
    await ctx.add('落日西沉。\n<SceneLocation>青桐渡</SceneLocation>');
    assert.equal(read().point.id,'ford');
    app.set('updates',false);await ctx.add(news(broken));app.set('updates',true);
    assert.equal(read().reports.length,0);
    const target=read().reportTarget;
    await ctx.change('B');app.useWorld(chart());await ctx.add('落日西沉。');
    assert.ok(app.addReport(target,'榆木桥','中断','亲见'));assert.equal(read().reports.length,0);
    app.dispose();
});
test('手动纠正优先，迟到的卡片变量不能覆写玩家同楼层的手动选择',async()=>{
    const {ctx,app,read,send,world}=await setup();await send();
    await ctx.add(mark('鹿鸣哨里，南星接过书。','鹿鸣哨','南星接过书'));
    await app.setPoint(world.places[2]);
    ctx.chat[0].variables=[{stat_data:{主角:{位置:'青桐渡'}}}];
    await ctx.eventSource.emit('GENERATION_ENDED',1);await tick();
    assert.equal(read().point.id,'bridge');assert.equal(read().source,'手动');app.dispose();
});
