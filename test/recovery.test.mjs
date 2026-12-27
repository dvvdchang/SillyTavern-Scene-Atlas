import {test} from 'node:test';
import assert from 'node:assert/strict';
import {host} from './host.js';
import {KEY,session} from '../session.js';
import {worldData} from '../world.js';
import {variablePlace} from '../locate.js';
import {UPDATE_RULE} from '../updates.js';
import {analysisBody,analysisSources,parseRecovery} from '../recovery.js';

const local=()=>worldData({id:'world-repair',name:'雾川郡',width:2000,height:1400,widthKm:25,places:[
    {id:'post',name:'雾川驿',x:.23,y:.45,note:'榆木桥可通行。'},
    {id:'ford',name:'青桐渡',x:.23,y:.36},
    {id:'bridge',name:'榆木桥',x:.30,y:.45,aliases:['老木桥']},
    {id:'fort',name:'鹿鸣哨',x:.35,y:.38},
    {id:'hidden',name:'暗沙港',hidden:true,x:.81,y:.78},
]});
const mvu='\n<UpdateVariable><Analysis>仅卡片的内部结算</Analysis><JSONPatch>[{"op":"replace","path":"/环境/地点","value":"青桐渡"}]</JSONPatch></UpdateVariable>\n<StatusPlaceHolderImpl/>';
const quote='榆木桥的桥面已经坍塌';
const text='你看见'+quote+'。身边的船夫把渡船系在木桩上。';
const row=(地点,状态,依据,来源='亲见')=>({地点,状态,依据,来源});
const tag=(位置,依据='',变化=[])=>JSON.stringify({位置,依据,变化});
const good=tag('原地','',[row('榆木桥','中断',quote)]);
const marked=value=>'\n<SceneAtlas>'+value+'</SceneAtlas>';
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function run({answer=good,mode='missing',ctx=host(),world=local()}={}){
    const requests=[];
    ctx.name1='南星';
    ctx.chatCompletionSettings={chat_completion_source:'deepseek'};
    ctx.getChatCompletionModel=()=> 'deepseek-v4-pro';
    ctx.ChatCompletionService={processRequest:async(payload,options,extract,signal)=>{
        requests.push({payload,options,signal});return {content:typeof answer==='function'?await answer():answer};
    }};
    let view;
    const app=session(()=>ctx,{clear(){},async search(){throw Error('unwanted lookup')}},v=>view=v,{get:async()=>world});
    await delay(1);
    if(!view.point){app.useWorld(world);await app.setPoint(world.places[0])}
    app.set('updates',true);
    if(mode!=='off')app.analysis('flash',mode);
    const prepare=async(type='normal',dryRun=false)=>{
        const data={chat:[{role:'user',content:'继续'}],dryRun};
        await ctx.eventSource.emit('GENERATION_AFTER_COMMANDS',type,{},dryRun);
        await ctx.eventSource.emit('CHAT_COMPLETION_PROMPT_READY',data);
        return data.chat;
    };
    const finish=async(mes,props={})=>{
        const i=ctx.chat.push({is_user:false,swipe_id:0,mes,...props})-1;
        await ctx.eventSource.emit('MESSAGE_RECEIVED',i,'normal');
        await ctx.eventSource.emit('GENERATION_ENDED',ctx.chat.length);
        await delay(5);
    };
    return {ctx,world,app,requests,prepare,finish,read:()=>view};
}

test('读取真实卡的环境地点与所在，跳过初值和很泛的所在，不让它遮盖明确地点',()=>{
    const names=['雾川驿','青桐渡','鹿鸣哨'];
    const env=(地点,所在)=>variablePlace({stat_data:{环境:{地点,所在}}},names);
    assert.equal(env('未定','落脚处'),'');
    assert.equal(env('雾川驿','驿舍檐下'),'雾川驿');
    assert.equal(env('大明雾川郡·青桐渡','码头'),'青桐渡');
    assert.equal(env('未定','鹿鸣哨门前'),'鹿鸣哨');
    assert.equal(env('雾川驿至青桐渡的途中','路上'),'');
    assert.equal(variablePlace({stat_data:{玩家:{位置:'青桐渡'},环境:{地点:'雾川驿'}}},names),'青桐渡');
});
test('单独解析只取本轮正文，移除变量块、代码、状态栏、思考和截断的地理尾部',()=>{
    const raw='<think>隐藏想法</think><details>草稿</details>\n~~~\n例子\n~~~\n'+text+mvu+marked(good);
    assert.equal(analysisBody(raw),text);
    assert.equal(analysisBody(text+'\n<SceneAtlas>{"位置":"青'),text);
    assert.equal(analysisBody(text+'\n<UpdateVariable><Analysis>内部'),text);
    assert.equal(analysisBody('...'+mvu),'');
    assert.equal(analysisBody('<script>fetch("not a real story")</script>'),'');
});
test('默认不调用，明确选择后才按完整请求触发，不把授权写进共享聊天',async()=>{
    const {app,ctx,requests,prepare,finish,read}=await run({mode:'off'});
    await prepare();await finish(text);assert.equal(requests.length,0);
    app.analysis('flash','missing');
    const req=await prepare();assert.equal(req.at(-1).content,UPDATE_RULE);
    await finish(text+mvu);
    assert.equal(requests.length,1);assert.equal(read().reports.length,1);
    const {payload,options}=requests[0];
    assert.equal(payload.model,'deepseek-flash');assert.equal(payload.stream,false);assert.equal(payload.include_reasoning,false);
    assert.equal(payload.messages.length,2);assert.doesNotMatch(JSON.stringify(payload),/JSONPatch|内部结算|暗沙港|<SceneAtlas>|<UpdateVariable>|StatusPlaceHolder|南星以前/);
    assert.equal(ctx.chat.at(-1).mes,text+mvu);
    assert.match(ctx.prompt,/榆木桥（中断）/);assert.deepEqual(options,{});
    assert.doesNotMatch(JSON.stringify(ctx.chatMetadata),/deepseek-flash|api_key|missing|reverse_proxy|proxy_password/);
    app.dispose();
});

test('合格空变化不重发，重复事件和安静生成不自动解析，独立模式从主请求去掉标记指令',async()=>{
    const {app,ctx,requests,prepare,finish,read}=await run();
    await prepare();await finish(text+marked(tag('原地')));
    await ctx.eventSource.emit('MESSAGE_UPDATED',0);await ctx.eventSource.emit('MESSAGE_SWIPED',0);
    for(const mode of ['quiet','impersonate']){await prepare(mode);await finish(text)}
    await prepare('normal',true);await finish(text);
    await prepare();await finish('...');assert.equal(requests.length,0);
    app.analysis('flash','separate');
    assert.equal((await prepare()).length,1);assert.equal(read().markerRule,'');
    await finish(text);assert.equal(requests.length,1);
    await ctx.eventSource.emit('GENERATION_ENDED',ctx.chat.length);await ctx.eventSource.emit('MESSAGE_UPDATED',ctx.chat.length-1);
    await app.recover();assert.equal(requests.length,1);
    assert.equal(read().reports[0].supplement,true);app.dispose();
});

test('同一回合两组都漏写，MVU 只复制上一楼的旧坐标时补回终点，绝不代改原变量',async()=>{
    const proof='南星跟着江晏跨进鹿鸣哨的栅门';
    const story=proof+'，脚底一软。哨兵迎了出来。';
    const {app,ctx,requests,world,prepare,finish,read}=await run({answer:tag('鹿鸣哨',proof,[row('鹿鸣哨','通行',proof)])});
    const props=()=>({variables:[{stat_data:{环境:{地点:'青桐渡',所在:'青桐渡渡口'},身况:{体力:72}}}]});
    await app.setPoint(world.places[1]);await prepare();
    ctx.chat.push({is_user:true,mes:'我和江晏出发去鹿鸣哨。',...props()});
    await ctx.eventSource.emit('MESSAGE_SENT',0);
    await finish(story,props());
    assert.equal(requests.length,1);assert.equal(read().source,'补解析');assert.equal(read().point.id,'fort');
    assert.deepEqual(ctx.chat[1].variables,props().variables);assert.equal(ctx.chat[1].mes,story);
    assert.doesNotMatch(ctx.prompt,/鹿鸣哨（通行）/);
    assert.deepEqual(read().journey.stops.map(p=>p.point.id),['post','ford','fort']);
    ctx.chat.push({is_user:true,mes:'我把信打开。',...props()});await ctx.eventSource.emit('MESSAGE_SENT',2);
    assert.equal(read().point.id,'fort');
    ctx.chat.pop();await ctx.eventSource.emit('MESSAGE_DELETED',2);ctx.chat.pop();
    await ctx.eventSource.emit('MESSAGE_DELETED',1);assert.equal(read().point.id,'ford');app.dispose();
});
test('MVU 与已抵达地点不同时，保留两种名称和地图点，见闻正常补入',async()=>{
    const proof='南星已到鹿鸣哨';
    const {ctx,app,prepare,finish,read}=await run({answer:tag('鹿鸣哨',proof,[row('榆木桥','中断',quote)])});
    await prepare();await finish(text+proof+'。'+mvu,{variables:[{stat_data:{环境:{地点:'青桐渡',所在:'青桐渡渡口'}}}]});
    assert.equal(read().point.id,'fort');assert.match(ctx.prompt,/地图参照：鹿鸣哨/);
    assert.match(ctx.prompt,/卡片地名：青桐渡/);assert.equal(read().reports[0].name,'榆木桥');
    assert.equal(read().journey.stops.length,2);app.dispose();
});
test('仅手动模式、返回异常、取消后重试和重载不自动计费',async()=>{
    let value='bad';
    const {ctx,app,world,requests,prepare,finish,read}=await run({mode:'manual',answer:()=>value});
    await prepare();await finish(text);assert.equal(requests.length,0);await app.recover();
    assert.equal(requests.length,1);assert.equal(read().reports.length,0);assert.match(read().analysis.note,/未更改/);
    value=good;await app.recover();assert.equal(requests.length,2);assert.equal(read().reports.length,1);
    app.dispose();ctx.chatMetadata=structuredClone(ctx.chatMetadata);
    const reopened=await run({world,ctx,mode:'off'});
    assert.equal(reopened.read().analysis.mode,'off');assert.equal(reopened.read().reports.length,1);
    assert.equal(reopened.read().reports[0].supplement,true);
    await reopened.prepare();await reopened.finish(text);assert.equal(reopened.requests.length,0);reopened.app.dispose();
});
test('仅补缺失项，已通过校验的主模型数据不会被第二份回答推翻',async()=>{
    const proof='榆木桥修好通车了';
    const {ctx,app,requests,prepare,finish,read}=await run({answer:tag('原地','',[row('榆木桥','中断',quote),row('青桐渡','受限','青桐渡只放渔船')])});
    await prepare();await finish(text+'后来'+proof+'。青桐渡只放渔船。'+marked(tag('原地','',[row('榆木桥','通行',proof),row('青桐渡','受限','这是模型虚构的依据')])));
    assert.equal(requests.length,1);assert.match(ctx.prompt,/榆木桥（通行）/);assert.match(ctx.prompt,/青桐渡（受限）/);
    assert.doesNotMatch(ctx.prompt,/榆木桥（中断）/);assert.equal(read().reports.length,2);app.dispose();
});

test('真实流式顺序先 GENERATION_ENDED 再收到回复，等 MVU 补上占位符再仅解析一次',async()=>{
    const ctx=host();ctx.eventTypes.CHARACTER_MESSAGE_RENDERED='CHARACTER_MESSAGE_RENDERED';
    const {app,requests,prepare,read}=await run({ctx,mode:'separate'});
    await prepare();ctx.chat.push({is_user:false,mes:text,swipe_id:0});
    await ctx.eventSource.emit('GENERATION_ENDED',1);
    await ctx.eventSource.emit('MESSAGE_RECEIVED',0,'normal');
    ctx.chat[0].mes+=mvu;
    await ctx.eventSource.emit('MESSAGE_UPDATED',0);
    assert.equal(requests.length,0);
    await ctx.eventSource.emit('CHARACTER_MESSAGE_RENDERED',0,'normal');
    await delay(20);assert.equal(requests.length,1);assert.equal(read().reports.length,1);
    await ctx.eventSource.emit('CHARACTER_MESSAGE_RENDERED',0,'normal');
    await ctx.eventSource.emit('GENERATION_ENDED',1);
    await delay(20);assert.equal(requests.length,1);assert.equal(read().reports.length,1);app.dispose();
});
test('中途停止、新消息、删楼、切图切卡、手动更改坐标、关闭和卸载不让迟到结果落地',async()=>{
    for(const op of ['stop','next','delete','world','chat','manual','disable','dispose','cancel','edit']){
        let resolve;
        const {app,ctx,prepare,finish,requests,read,world}=await run({answer:()=>new Promise(r=>resolve=r)});
        await prepare();await finish(text);assert.equal(requests.length,1);
        if(op==='stop')await ctx.eventSource.emit('GENERATION_STOPPED');
        if(op==='next')await ctx.add('我再等一会儿。',true);
        if(op==='delete'){ctx.chat.pop();await ctx.eventSource.emit('MESSAGE_DELETED',0)}
        if(op==='world')app.useWorld({...world,id:'world-other'});
        if(op==='chat')await ctx.change('B');
        if(op==='manual')await app.setPoint(world.places[1]);
        if(op==='disable')app.set('updates',false);
        if(op==='dispose')app.dispose();
        if(op==='cancel')app.cancelRecovery();
        if(op==='edit'){ctx.chat[0].mes='新版本。';await ctx.eventSource.emit('MESSAGE_EDITED',0)}
        resolve(good);await delay(10);
        assert.equal(requests[0].signal.aborted,true,op);assert.equal(read().reports.length,0,op);
        assert.doesNotMatch(ctx.prompt,/榆木桥（中断）/);if(op!=='dispose')app.dispose();
    }
});
test('用户选定的连接不静默切换，当前直连不可用时不改走其他账号',async()=>{
    const ctx=host(),calls=[];
    ctx.ConnectionManagerRequestService={
        getSupportedProfiles(){return [{api:'deepseek',model:'test-model',name:'测试',id:'test'},{api:'kobold',model:'local',name:'排除',id:'other'}]},
        validateProfile(p){return {selected:p.api==='kobold'?'textgenerationwebui':'openai'}},
        sendRequest:async(...args)=>{calls.push(args);return {content:good}},
    };
    const {app,prepare,finish,read,requests}=await run({ctx,mode:'off'});
    assert.deepEqual(analysisSources(ctx).map(o=>o.id),['flash','profile:test']);
    app.analysis('profile:test','missing');await prepare();await finish(text);
    assert.equal(calls.length,1);assert.equal(calls[0][0],'test');assert.equal(calls[0][3].includePreset,false);
    assert.equal(calls[0][3].stream,false);assert.equal(read().reports.length,1);
    ctx.ConnectionManagerRequestService.getSupportedProfiles=()=>[];await prepare();await finish(text);
    assert.equal(requests.length,0);assert.equal(calls.length,1);
    ctx.chatCompletionSettings.reverse_proxy='https://example.invalid/';
    assert.deepEqual(analysisSources(ctx),[]);app.dispose();
});

test('到达地和变更写在相邻句时用近处原文核对，另起地点不得挪用证据，位置与变化各自验证',()=>{
    const body='小满集的集口出现在眼前。'+'路边有两根木桩。'.repeat(5)+'南星亲眼看着守门人撤走路障。南星和江晏进了集。';
    const rec=tag('小满集','南星和江晏进了集。',[row('小满集','通行','南星亲眼看着守门人撤走路障。')]);
    const pack=story=>parseRecovery({text:story,current:'鹿鸣哨',actor:'南星',known:['鹿鸣哨','青桐渡','小满集']},rec);
    const ok=pack(body);
    assert.equal(JSON.parse(ok.value).变化[0].状态,'通行');
    for (const replacement of ['又折返到青桐渡。','转眼到了另一处关卡。','山风吹得人睁不开眼。'.repeat(30)]){
        const safe=pack(body.replace('南星亲眼',replacement+'南星亲眼'));
        assert.equal(JSON.parse(safe.value).位置,'小满集');assert.deepEqual(JSON.parse(safe.value).变化,[]);
    }
});
test('解析目标是旧稿或看不见的地名时不能凭空移动或发送查询，原文外的证据不生效',async()=>{
    const input={text,actor:'南星',known:['榆木桥'],current:'雾川驿'};
    for(const output of ['{}',tag('青桐渡','南星在青桐渡门口。'),tag('原地','',[row('榆木桥','中断','正文里没有这句话')]),tag('原地','',[row('榆木桥','通行',quote)]),'<think>思考</think>'+good,'[]','null'])assert.equal(parseRecovery(input,output),null,output);
    assert.equal(parseRecovery(input,'~~~json\n'+good+'\n~~~'),null);
    const proof='南星到了月汐港。';
    const {app,ctx,finish,prepare,read}=await run({answer:tag('月汐港',proof)});
    await prepare();await finish('雨过天晴，'+proof);
    assert.equal(read().awaiting,'月汐港');assert.equal(read().journey.unique,1);assert.equal(ctx.prompt,'');app.dispose();
});

test('实机粮行回合已由卡片和位置标记共同确认，正文只写店内动作也不付费重复核对',async()=>{
    const proof='南星把两张名单并排摊在粮行长凳上';
    const {app,requests,prepare,finish,read}=await run();
    await prepare();await finish(proof+'，江晏拿袖子挡住米糠。'+marked(tag('青桐渡',proof)),{variables:[{stat_data:{环境:{地点:'青桐渡',所在:'青桐渡粮行'}}}]});
    assert.equal(read().point.name,'青桐渡');assert.equal(read().issue,'');assert.equal(requests.length,0);app.dispose();
});

test('被校验拒绝的错误主角位置不阻止补解析恢复正确终点',async()=>{
    const proof='南星向船家出示了路引';
    const {app,requests,prepare,finish,read}=await run({answer:tag('青桐渡',proof)});
    await prepare();await finish('江晏自己走进了鹿鸣哨。青桐渡的棚子下，'+proof+'。'+marked(tag('鹿鸣哨','江晏自己走进了鹿鸣哨')));
    assert.equal(requests.length,1);assert.equal(read().point.id,'ford');assert.equal(read().journey.stops.length,2);app.dispose();
});

test('实机事件次序中卡片先刷新一次，再收到回复，第二次渲染才启动，重复事件不会重复计费',async()=>{
    const ctx=host();ctx.eventTypes.CHARACTER_MESSAGE_RENDERED='CHARACTER_MESSAGE_RENDERED';
    const {app,prepare,requests,read}=await run({ctx,mode:'missing'});
    await prepare();ctx.chat.push({is_user:false,swipe_id:0,mes:text});
    await ctx.eventSource.emit('GENERATION_ENDED',1);ctx.chat[0].mes+=mvu;
    await ctx.eventSource.emit('CHARACTER_MESSAGE_RENDERED',0);assert.equal(requests.length,0);
    await ctx.eventSource.emit('MESSAGE_RECEIVED',0);await ctx.eventSource.emit('CHARACTER_MESSAGE_RENDERED',0);
    await ctx.eventSource.emit('CHARACTER_MESSAGE_RENDERED',0);await ctx.eventSource.emit('MESSAGE_RECEIVED',0);
    await delay(8);assert.equal(requests.length,1);assert.equal(read().reports.length,1);
    app.dispose();
});
test('旧版第三轮的开哨与船票，原地省略地名时保留来源，不把明信片上的字样算成抵达',async()=>{
    const body='南星亲眼看着哨门打开，山路上的行人不再被拦。明信片底下印着「月汐港」。';
    const response=tag('原地','',[row('鹿鸣哨','通行','山路上的行人不再被拦'),row('月汐港','发现','底下印着「月汐港」')]);
    const {app,ctx,prepare,finish,world,read}=await run({answer:response});await app.setPoint(world.places[3]);
    await prepare();await finish(body);
    assert.equal(read().point.id,'fort');assert.equal(read().journey.unique,2);
    assert.match(ctx.prompt,/鹿鸣哨（通行）/);assert.match(ctx.prompt,/月汐港（发现，未定位）/);
    assert.doesNotMatch(ctx.prompt,/亲见|来源|传闻/);assert.ok(read().reports.every(r=>r.source==='亲见'));
    assert.ok(read().reports.every(r=>r.supplement&&!r.manual));
    app.dispose();
});
test('补解析请求体积有界，不携带全局聊天、配置、脚本、状态和预设，不发送底图和坐标',async()=>{
    const {app,ctx,prepare,finish,requests}=await run();
    ctx.chat.push({is_user:true,mes:'不要把这一段旧聊天带到第二个模型'});
    await prepare();await finish('<details>仅供作者的说明</details>\n<UpdateVariable>卡片隐私</UpdateVariable>\n'+'走'.repeat(12500)+text+mvu);
    const {payload}=requests[0];const data=JSON.parse(payload.messages.at(-1).content);
    assert.equal(data.正文.length,10000);assert.ok(data.正文.endsWith(text));
    assert.deepEqual(Object.keys(data),['玩家','参考位置','已知地点','正文']);
    assert.doesNotMatch(JSON.stringify(payload),/旧聊天|作者的说明|卡片隐私|StatusPlace|内部结算|暗沙港|123\\.45|data:image|secret_id/);
    assert.equal(payload.max_tokens,960);app.dispose();
});
test('后来的回复或重新渲染不能给旧请求续费，等待中的用户补记优先',async()=>{
    let finishCall;
    const {ctx,prepare,app,requests,read}=await run({answer:()=>new Promise(r=>finishCall=r)});
    await prepare();await ctx.add(text);await ctx.eventSource.emit('GENERATION_ENDED',1);
    const v=read();assert.ok(v.analysis.busy);
    await app.recover();assert.equal(requests.length,1);
    assert.equal(app.addReport(v.reportTarget,'榆木桥','通行','亲见'),'');
    finishCall(good);await delay(15);
    assert.match(ctx.prompt,/榆木桥（通行）/);assert.doesNotMatch(ctx.prompt,/榆木桥（中断）/);app.dispose();
});
test('补解析出的原文名与不变的旧变量分歧时提醒，切到无关聊天后清除提示',async()=>{
    const proof='南星跨进鹿鸣哨的栅门';
    const {ctx,prepare,app,finish,read,world}=await run({answer:tag('鹿鸣哨',proof)});
    const same={variables:[{stat_data:{环境:{地点:'青桐渡'}}}]};
    await app.setPoint(world.places[1]);ctx.chat.push({is_user:true,mes:'继续',...same});
    await prepare();await finish(proof+'。',same);assert.match(read().conflict,/地图参照：鹿鸣哨.*卡片地名：青桐渡/);
    await ctx.change('empty');assert.equal(read().conflict,'');assert.equal(read().analysis.mode,'off');app.dispose();
});

test('非流式酒馆先收到无版本号的消息再设为首版，只有首版应当完成解析',async()=>{
    for(const swipe of [0,1]) {
        const ctx=host();ctx.eventTypes.CHARACTER_MESSAGE_RENDERED='CHARACTER_MESSAGE_RENDERED';
        const {app,requests,prepare}=await run({ctx,mode:'separate'});
        await prepare();ctx.chat.push({is_user:false,mes:text});
        await ctx.eventSource.emit('MESSAGE_RECEIVED',0);
        ctx.chat[0].swipe_id=swipe;
        await ctx.eventSource.emit('CHARACTER_MESSAGE_RENDERED',0);
        await ctx.eventSource.emit('GENERATION_ENDED',1);
        await delay(15);
        assert.equal(requests.length,swipe===0?1:0);app.dispose();
    }
});
