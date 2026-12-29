import {test} from 'node:test';
import assert from 'node:assert/strict';
import {host} from './host.js';
import {session} from '../session.js';
import {detectScene} from '../locate.js';
import {focusFor} from '../geo.js';
import {worldData} from '../world.js';

const point=(id,name,x,y,kind,elevationM=20)=>({id,name,x,y,kind,elevationM});
const data=()=>({id:'world-river-inn',name:'水乡',width:2000,height:1400,widthKm:10,places:[
    point('inn','梧灯驿',.42,.55,'驿站',42),point('store','石螺仓',.42,.365,'仓库'),
    point('tea','折桂茶楼',.42,.49,'茶楼',44),point('ridge','铜铃岭',.42,.72,'自然',202),
    point('bridge','绛纱桥',.49,.55,'桥梁'),point('gate','青帆渡',.42,.48,'渡口'),
    point('one','鹿耳药房',.39,.49,'医疗'),point('two','木棉药房',.485,.49,'医疗'),
    point('shop','百合书店',.43,.71,'商店'),point('ford','白石津',.41,.71,'渡口'),
]});
const tagged=(s,n)=>s+'\n<SceneLocation>'+n+'</SceneLocation>';
const tick=()=>new Promise(r=>setTimeout(r,0));
async function run(start='inn',raw=data(),online){
    const ctx=host();ctx.name1='南星';ctx.name2='江晏';
    const world=worldData(raw),get=id=>world.places.find(p=>p.id===id);
    const lookups=[];let view,app;
    const service={clear(){},search:async q=>{lookups.push(q);return []},...online};
    const create=()=>session(()=>ctx,service,v=>view=v,{get:async()=>world});
    app=create();
    if(online){await app.set('enabled',true);await app.setPoint(start)}
    else{app.useWorld(world);await app.setPoint(get(start))}
    app.set('marker',true);
    const emit=(...args)=>ctx.eventSource.emit(...args);
    const ask=async input=>{await emit('GENERATION_AFTER_COMMANDS','normal',{},false);await ctx.add(input,true);await tick();return ctx.prompt};
    const tell=async reply=>{await ctx.add(reply);await emit('GENERATION_ENDED',ctx.chat.length);await tick()};
    const visit=async (q,r,name)=>{await ask(q);await tell(tagged(r,name))};
    const reload=async()=>{app.dispose();ctx.chatMetadata=structuredClone(ctx.chatMetadata);app=create();await tick()};
    return {ctx,get app(){return app},read:()=>view,get,lookups,emit,ask,tell,visit,reload};
}
const facing='我和江晏在梧灯驿门前站定，面朝绛纱桥。“我盯左手边，你盯右手边。”我没有离开门口。';
test('玩家明确在地标门前站定，发出前先换参照再算左右',async()=>{
    const f=await run('store');
    const prompt=await f.ask(facing);
    assert.equal(f.read().point.id,'inn');assert.match(prompt,/当前位置：梧灯驿/);
    assert.match(prompt,/绛纱桥.*东方向.*700米/);assert.match(prompt,/左方.*折桂茶楼（北/);assert.match(prompt,/右方.*百合书店（南/);
    assert.doesNotMatch(prompt,/当前位置：石螺仓/);assert.ok(prompt.length<=240);
    await f.tell(tagged('南星没动。','梧灯驿门前'));
    assert.equal(f.read().journey.stops.length,2);f.app.dispose();
});
test('站定语序和同行主语都能识别，不把站定两个字送去搜索',()=>{
    for(const mes of ['我在梧灯驿门前站定。','我与江晏在梧灯驿门口停下脚步，面向渡口。','江晏和我一起在梧灯驿正门站定。','南星在梧灯驿前站稳。','我已经在梧灯驿门外站定了。']){
        assert.equal(detectScene({mes,is_user:true},'南星',['梧灯驿']),'梧灯驿',mes);
    }
});
test('同伴、回忆、指令、否定、等待和假设不能校正起点',()=>{
    for(const mes of ['我想象自己在梧灯驿门前站定。','我记得上次在梧灯驿门前站定。','如果我在梧灯驿门前站定，能看到哪里？','江晏在梧灯驿门前站定。','我和江晏约好在梧灯驿门前站定。','我让江晏在梧灯驿门前站定。','我没有在梧灯驿门前站定。','“我在梧灯驿门前站定。”我把这句读了一遍。','我在梧灯驿门前站定之前，先要过河。','我准备在梧灯驿门前站定。','我在梧灯驿门前站定。原来只是一场梦。','我等江晏在梧灯驿门前站定。','请描写我在梧灯驿门前站定。','我在梧灯驿门前站定了吗？']){
        assert.equal(detectScene({mes,is_user:true},'南星',['梧灯驿']),'',mes);
    }
});
test('手动锁定和关闭自动定位不受起点校正或漏标补救影响',async()=>{
    for(const [key,value] of [['locked',true],['auto',false]]){
        const f=await run('store');await f.app.set(key,value);
        await f.ask(facing);await f.tell('木棉药房的门敞开着。南星一进门就闻到了药味。');
        assert.equal(f.read().point.id,'store');assert.equal(f.read().awaiting,'');f.app.dispose();
    }
});

const shopReply='木棉药房的铺面果然敞亮，临街两扇门板全卸了，药柜从门口排到后墙。南星一进门就被药味冲了个跟头。';
const hillReply='江晏朝山上指了指。铜铃岭的山道不算陡，可扛着竹竿爬是另一回事。南星爬到半腰，喘得像拉风箱。'
    +'“歇会吧。”江晏把竹竿换到另一边。'.repeat(25)+'到了岭顶，风大了。大青石在太阳下发亮。南星把油布包搁在青石上，打开夹布。';
test('漏标后跨句核对真实进店，原有附近推荐与正文第二家衔接',async()=>{
    const f=await run('tea');
    await f.visit('找两家药房说说，先别出发。','“先是鹿耳药房，再是木棉药房。”','原地');
    assert.match(await f.ask('“就去你刚才提到的第二家。”我拉上他去认戳。'),/所问地标：木棉药房/);
    await f.tell(shopReply+'掌柜摆弄着药秤。'.repeat(160)+'“我明天去鹿耳药房。”');
    assert.equal(f.read().point.id,'two');assert.equal(f.read().source,'正文推断');
    assert.equal(f.read().journey.stops.length,2);
    await f.emit('MESSAGE_UPDATED',f.ctx.chat.length-1);
    assert.equal(f.read().journey.stops.length,2);
    await f.reload();assert.equal(f.read().point.id,'two');
    const next=await f.ask('找一个过夜的地方。');assert.match(next,/当前位置：木棉药房/);
    assert.deepEqual(f.lookups,[]);f.app.dispose();
});
test('山名、本人爬山、实际登顶和在场动作共同补位',async()=>{
    const f=await run();
    await f.ask('我跟江晏去登高，到了高处才拆开信。');
    await f.tell(hillReply);
    assert.equal(f.read().point.id,'ridge');
    assert.match(f.ctx.prompt,/当前位置：铜铃岭.*海拔202米/);
    assert.equal(f.read().journey.stops.length,2);
    f.ctx.chat[1].mes='她独自出发，南星等在山脚。';f.ctx.chat[1].swipe_id=1;
    await f.emit('MESSAGE_SWIPED',1);assert.equal(f.read().point.id,'inn');assert.equal(f.read().journey.stops.length,1);
    f.ctx.chat[1].mes=hillReply;f.ctx.chat[1].swipe_id=0;
    await f.emit('MESSAGE_SWIPED',1);assert.equal(f.read().point.id,'ridge');
    f.app.dispose();
});
test('信息不够时不为旁人、远观、想象和隐藏内容记一次到访',async()=>{
    for(const reply of [
        '江晏一进木棉药房就见到了掌柜。南星还在外面。',shopReply.replace('南星','江晏'),
        '南星看见木棉药房的门开着。南星一进门就被雨伞绊到了。','木棉药房的对面是酒馆。南星一进门就点了一杯酒。',
        '木棉药房的掌柜站在门外。南星并没有进门。','木棉药房的纸灯笼亮着。南星走进隔壁的房子。',
        '南星想象着木棉药房的铺面。南星一进门便能闻到药香。',
        shopReply+'原来只是一场梦。','“'+shopReply+'”','<details>'+shopReply+'</details>','<UpdateVariable>'+shopReply+'</UpdateVariable>',
        '<!-- '+shopReply+' -->','~~~txt\n'+shopReply+'\n~~~','<StatusBlock>'+shopReply+'</StatusBlock>',
        '铜铃岭的山道陡。南星爬到半腰，没有继续。江晏到了岭顶。南星把水壶收起来。',
        '铜铃岭的山道很远。南星还在半山腰。“到了岭顶，风大。”南星把油布包搁在石头上。',
        '铜铃岭的山道不陡。南星爬到半腰。要是到了岭顶，南星把画架打开就能画。',
        hillReply.replace('南星爬到','江晏爬到'),hillReply.replace('到了岭顶','还没到岭顶'),
        hillReply+'南星已经离开了这里，仍在路上。',hillReply+'原来只是一场梦。',
    ]){
        const f=await run();await f.ask('我等江晏带路。');await f.tell(reply);
        assert.equal(f.read().point.id,'inn',reply.slice(-80));assert.equal(f.read().journey.stops.length,1);
        assert.deepEqual(f.lookups,[]);f.app.dispose();
    }
});
test('明确标记、明确的新落点优先，隐藏或重名地标不猜',async()=>{
    for(const [reply,name] of [[tagged(shopReply,'原地'),'inn'],[tagged(shopReply,'石螺仓'),'store'],[shopReply+'后来南星抵达了石螺仓。','store']]){
        const f=await run();await f.ask('一起去看看。');await f.tell(reply);
        assert.equal(f.read().point.id,name);f.app.dispose();
    }
    for(const hidden of [true,false]){
        const raw=data();
        if(hidden)Object.assign(raw.places.find(p=>p.id==='two'),{hidden:true,x:.66}); // outside discovered 13%
        else raw.places.push(point('another','木棉药房',.44,.48,'医疗'));
        const f=await run('inn',raw);await f.ask('找地方问问。');await f.tell(shopReply);
        assert.equal(f.read().point.id,'inn');assert.equal(f.read().journey.stops.length,1);
        if(hidden)assert.doesNotMatch(f.ctx.prompt,/木棉药房/);f.app.dispose();
    }
});
test('现实地图从已知候选补位，不把正文传给地名搜索',async()=>{
    const here={name:'钟楼',lat:31.2,lon:121.5},drug={name:'木棉药房',lat:31.202,lon:121.5,kind:'医疗',type:'pharmacy'};
    const f=await run(here,data(),{nearby:async()=>[drug]});
    await f.ask('我去取药。');await f.tell(shopReply);
    assert.equal(f.read().point.name,drug.name);assert.deepEqual(f.lookups,[]);
    const n=await f.ask('我和同伴在钟楼门前站定，面向木棉药房。');
    assert.equal(f.read().point.name,here.name);assert.deepEqual(f.lookups,[]);assert.match(n,/钟楼/);f.app.dispose();
});

const tea='折桂茶楼',home='梧灯驿',ridge='铜铃岭';
const toTea=async f=>f.visit('我带上湿账页，找个能晾纸的地方。','南星到了折桂茶楼。南星把湿账页摊平。没说出口的私人暗号。',tea);
const climb=async f=>f.visit('咱们接着登山吧。','南星到了铜铃岭。',ridge);
const repeated='“咱们回最早晾账页的那家店吧。”我跟江晏回去。';
test('回某地和返回某地能优先给出已知目的地，保留已抵达和未动身的区别',async()=>{
    for(const q of ['“咱们回折桂茶楼吧。”','我们返回折桂茶楼吧。','我想再回折桂茶楼看看。','我回折桂茶楼。','我和江晏回折桂茶楼。']){
        const f=await run('ridge');f.app.set('count',1);
        const p=await f.ask(q);assert.match(p,/折桂茶楼.*北.*1\.6公里/,q);
        assert.equal(f.read().point.id,'ridge',q);
        await f.tell('南星回到了折桂茶楼。');assert.equal(f.read().point.id,'tea');
        f.app.dispose();
    }
    for(const q of ['不回折桂茶楼。','我不想再回折桂茶楼。','他回折桂茶楼了。','我回忆起折桂茶楼。','我让她回折桂茶楼。','别返回折桂茶楼。','昨天回折桂茶楼。']){
        assert.equal(focusFor(q,data().places,true),undefined,q);
    }
});
test('不报店名时由已到访的地点及本人的历史动作找回目标，原文不进入背景或记录',async()=>{
    const f=await run();await toTea(f);await climb(f);
    f.app.set('count',1);await f.reload();
    const p=await f.ask(repeated);
    assert.match(p,/当前位置：铜铃岭/);assert.match(p,/折桂茶楼.*北.*1\.6公里.*低158米/);
    assert.doesNotMatch(p,/暗号|晾纸|晾账页/);assert.doesNotMatch(JSON.stringify(f.ctx.chatMetadata),/暗号|湿账页/);
    assert.equal(f.read().point.id,'ridge');assert.equal(f.read().journey.stops.length,3);
    await f.tell('南星回到了折桂茶楼。');assert.equal(f.read().point.id,'tea');f.app.dispose();
});
test('动作回访不限于茶楼，同类两家不按距离猜，关闭分享不恢复候选',async()=>{
    const f=await run();
    await f.visit('我去借书。','南星走进百合书店，把旧书借走。','百合书店');
    await f.visit('我去鹿耳药房。','南星在鹿耳药房买了膏药。','鹿耳药房');
    await f.visit('我去木棉药房。','南星在木棉药房等朋友。','木棉药房');
    f.app.set('count',1);await climb(f);
    const p=await f.ask('咱们回上次买膏药的那家药房吧。');
    assert.match(p,/所问地标：鹿耳药房/);assert.equal(f.read().point.id,'ridge');
    await f.tell(tagged('南星没有离开。','原地'));assert.match(await f.ask('回之前借书的那家店吧。'),/所问地标：百合书店/);
    await f.tell(tagged('暂时留在这里。','原地'));
    const q=await f.ask('回那家药房吧。');assert.doesNotMatch(q,/所问地标：.*药房/);
    await f.tell(tagged('南星看着山下。','原地'));f.app.set('sendCulture',false);
    assert.doesNotMatch(await f.ask('咱们回上次买膏药的那家药房吧。'),/鹿耳药房/);f.app.dispose();
});
test('多次同类回访按最初和上次区分，缺证据、否定、改口和只提同伴不代选',async()=>{
    const f=await run();
    await f.visit('我去配药。','南星在鹿耳药房配药。','鹿耳药房');
    await f.visit('我去配药。','南星在木棉药房配药。','木棉药房');await climb(f);
    f.app.set('count',1);
    for (const [q,n] of [['回最初配药的那家药房。','鹿耳药房'],['回上次配药的那家药房。','木棉药房'],
        ['回配药的那家药房。',''],['回上次写信的那家药房。',''],['先不回上次配药的那家药房。',''],
        ['我让他回上次配药的那家药房。',''],['他回最早配药的那家药房。',''],['回上次配药的那家药房？算了，改去白石津。','白石津']]){
        const p=await f.ask(q);
        if(n)assert.ok(p.includes(n),q+' '+p);
        else assert.doesNotMatch(p,/所问地标：.*药房/,q);
        assert.equal(f.read().point.id,'ridge',q);
        await f.tell(tagged('暂时不动。','原地'));
    }
    f.app.dispose();
});
test('回访不得泄漏撤销的旧分支、未分享图层或越过扩查限制',async()=>{
    for(const mode of ['edit','layer','range','disabled','other']){
        const f=await run();await toTea(f);await climb(f);f.app.set('count',1);
        if(mode==='edit'){f.ctx.chat[1].mes='南星在原地。';await f.emit('MESSAGE_EDITED',1)}
        if(mode==='layer')f.app.set('sendCulture',false);
        if(mode==='range'){f.app.set('range',.05);f.app.set('maxRange',1000)}
        if(mode==='disabled')f.app.set('adapt',false);
        if(mode==='other'){await f.ctx.change('another');f.app.useWorld(worldData(data()));await f.app.setPoint(f.get('ridge'));f.app.set('count',1)}
        const p=await f.ask(repeated);assert.doesNotMatch(p,/折桂茶楼/,mode);
        f.app.dispose();
    }
});
test('现实地图回访复用到访坐标，超过普通半径但不扩查旧聊天',async()=>{
    const a={name:'青萝茶馆',lat:31.2,lon:121.5,kind:'餐饮'},b={name:'城南书院',lat:31.182,lon:121.5};
    const f=await run(a,data(),{nearby:async()=>[]});
    await f.ask('我在这里写信。');await f.tell(tagged('南星在茶馆写信。','原地'));
    await f.app.setPoint(b);
    const p=await f.ask('我们回青萝茶馆吧。');
    assert.match(p,/青萝茶馆.*北/);assert.equal(f.read().point.name,b.name);
    await f.tell('南星已回到青萝茶馆。');
    assert.equal(f.read().point.name,a.name);assert.deepEqual(f.lookups,[]);f.app.dispose();
});

test('漏标时抵达状语与紧接的本人动作可以同句确认，不能借旁人的主语',()=>{
    const read=mes=>detectScene({is_user:false,mes},'南星',['白鹭茶馆']);
    assert.equal(read('到了白鹭茶馆门口，南星先把湿伞靠在墙边。'),'白鹭茶馆');
    assert.equal(read('走到白鹭茶馆门前，你掏出票根。'),'白鹭茶馆');
    for(const s of ['江晏到了白鹭茶馆门口，南星先把湿伞靠在墙边。','如果到了白鹭茶馆门口，南星先把湿伞靠在墙边。','到了白鹭茶馆门口，南星还在山上等消息。','等到了白鹭茶馆门口，南星先把伞收起来。','“到了白鹭茶馆门口，你掏出票根。”'])assert.equal(read(s),'',s);
});

test('漏标时从明确出发意图和玩家在现场的连续动作补回借宿、入座、等渡',async()=>{
    const raw=data();raw.places.push(point('hotel','鹭江旅馆',.38,.55,'住宿'));
    const cases=[
        ['帮我找个能避雨的地方，咱们一起过去。','折桂茶楼在河岸拐角。楼上靠窗的桌子空着，店小二添了茶水。南星把画纸摊在桌上。','tea'],
        ['今晚得找家旅馆过夜，等到了我再签字。','鹭江旅馆的门脸很窄。柜台前，江晏拿到了房间钥匙。南星上楼的时候还在想那封信。','hotel'],
        ['我跟他去等船。到了渡口，我停下来。','青帆渡的班次牌挂在渡口的候船棚下。南星走近两步，凑过去读船班。','gate'],
    ];
    for(const [q,r,n] of cases){
        const f=await run('inn',raw);await f.ask(q);await f.tell(r);
        assert.equal(f.read().point.id,n,r);assert.deepEqual(f.lookups,[]);f.app.dispose();
    }
});

test('只有远景、伴侣到店、拒绝出发和跨行对白都不能补位',async()=>{
    const raw=data();raw.places.push(point('hotel','鹭江旅馆',.38,.55,'住宿'));
    for(const [q,r] of [
        ['今晚住哪？我们先别出发。','鹭江旅馆的门脸很窄。柜台前的房间钥匙挂着。南星上楼的时候还在想那封信。'],
        ['咱们一起过去避雨。','折桂茶楼在河岸对面。南星隔着窗看见楼上的桌子，伸手把画摊在桌上。'],
        ['帮我找个能避雨的地方，咱们一起过去。','折桂茶楼在对岸，楼上靠窗的桌子空着。江晏把画纸摊在桌上。南星仍在山脚。'],
        ['我跟他去等船。','青帆渡的船班告示贴在驿站。南星凑过去看班次。'],
        ['我跟他去等船。到了等船的地方，我等他。','青帆渡的船班告示牌挂在渡口棚子底下。南星在电话里听江晏凑过去看班次。'],
        ['我去取药。','她说：“那是个故事。\n木棉药房的大门敞开。南星一进门就闻到了药香。\n你信不信？”'],
        ['我们走吧。','木棉药房的门口有一块牌子，旁边是一家饼铺。南星一进门就闻到了奶香。'],
        ['我们走吧。','木棉药房的门前站着个人。南星一进门就被药味冲了个跟头。南星随后离开了这里。'],
        ['我们走吧。','木棉药房的门前站着个人。南星一进门就被药味冲了个跟头。南星随后登上了开往首都的巴士。'],
    ]){
        const f=await run('inn',raw);await f.ask(q);await f.tell(r);
        assert.equal(f.read().point.id,'inn',r);assert.equal(f.read().journey.stops.length,1);f.app.dispose();
    }
});

test('带有地点名的过去事件仍需匹配已到访目标，未完成的计划与猜测不能当作历史',async()=>{
    const f=await run();await f.visit('我先去折桂茶楼。','南星到了折桂茶楼。南星没有配药。',tea);
    await f.visit('我打算配药，今天先不办。','南星走进木棉药房躲雨。','木棉药房');
    await climb(f);f.app.set('count',1);
    assert.doesNotMatch(await f.ask('回上次配药的那家店。'),/所问地标：/);
    f.app.dispose();
});

test('已经回到了有明确依据的历史场景，在生成前完成校正，计划或问句均不提前到达',async()=>{
    for(const [q,arrived] of [['我已经回到了最早晾账页的那家店。',true],['我回到了上一次晾账页的地方，面朝青帆渡。',true],
        ['我想回上次晾账页的地方。',false],['“我已经回到了最早晾账页的那家店。”他把信念完。',false],['我回到上次晾账页的地方了吗？',false],['等我回到最早晾账页的那家店以后再说。',false]]){
        const f=await run();await toTea(f);await climb(f);f.app.set('count',1);
        const p=await f.ask(q);assert.equal(f.read().point.id,arrived?'tea':'ridge',q);
        if(arrived)assert.match(p,/当前位置：折桂茶楼/);
        if(q.startsWith('我想'))assert.match(p,/所问地标：折桂茶楼/);
        f.app.dispose();
    }
});
test('拆包的开场柜台和后来晾纸的茶楼分别指向两处旧地，不能把柜台当坐标',async()=>{
    const f=await run();
    await f.ask('梧灯驿的柜台下面还有东西。');await f.tell(tagged('柜台上压着一把伞。','原地'));
    await toTea(f);await climb(f);f.app.set('count',1);
    const p=await f.ask('“我把夹布留在最开始的柜台下面了。”我请他带我回去取。');
    assert.match(p,/所问地标：梧灯驿/);assert.equal(f.read().point.id,'ridge');
    await f.tell(tagged('先歇会儿。','原地'));
    assert.doesNotMatch(await f.ask('“我把夹布留在最开始的长椅下面了。”我请他带我回去取。'),/所问地标：梧灯驿/);
    assert.deepEqual(f.lookups,[]);f.app.dispose();
});
test('回访动作需要正文佐证，未兑现的打算不能变成到访证据',async()=>{
    const f=await run();await f.visit('我去买药。','南星抵达折桂茶楼喝茶。','折桂茶楼');await climb(f);
    f.app.set('count',1);
    assert.doesNotMatch(await f.ask('回上次买药的那家店。'),/所问地标：折桂茶楼/);
    f.app.dispose();
});
test('到达前的叙述不变成已抵达；有多句回忆或否认时不跨段补位',async()=>{
    assert.equal(detectScene({mes:'我抵达梧灯驿前，先给他打了电话。',is_user:true},'南星',['梧灯驿']),'');
    for(const value of ['江晏在电话里讲起往事。木棉药房的店门开着。南星一进门就碰翻了茶杯。','我回忆起从前。木棉药房的门口有人。南星一进门就被叫住。','木棉药房的店门开着。南星一进门就看见柜台。南星随后独自离开。']){
        const f=await run();await f.ask('接着说吧。');await f.tell(value);assert.equal(f.read().journey.stops.length,1,value);f.app.dispose();
    }
});
test('历史动作用于回访时不会越过重名、隐藏标注或相邻错店',async()=>{
    const f=await run();await toTea(f);await climb(f);
    const p=await f.ask('“回最早晾账页的那家店。”');assert.match(p,/所问地标：折桂茶楼/);
    await f.tell('折桂茶楼的门口挤满了人。百合书店的告示牌立在旁边。南星推门而入。');
    assert.equal(f.read().point.id,'ridge');
    f.app.dispose();
});

test('已选额外解析时，正文猜测不在解析前改变坐标；锁定和人工纠正继续生效',async()=>{
    for(const source of ['separate','missing']){
        const f=await run();
        f.ctx.chatCompletionSettings={chat_completion_source:'deepseek'};
        f.ctx.getChatCompletionModel=()=> 'deepseek-flash';
        f.ctx.ChatCompletionService={processRequest:async()=>{throw Error('no implicit provider request')}};
        f.app.set('updates',true);f.app.analysis('flash',source);
        assert.equal(f.read().analysis.mode,source);
        await f.ask('我们去认药。');await f.tell(shopReply);
        assert.equal(f.read().point.id,'inn',source);assert.equal(f.read().journey.stops.length,1);
        await f.app.setPoint(f.get('one'));await f.emit('MESSAGE_UPDATED',1);
        assert.equal(f.read().point.id,'one',source);f.app.dispose();
    }
});
test('当前已编辑的历史动作和图层要重新核实，停在旧店不会重记到访',async()=>{
    const f=await run();await toTea(f);await climb(f);f.app.set('count',1);
    f.ctx.chat[1].mes='南星到了折桂茶楼，在门口打伞。';
    await f.emit('MESSAGE_EDITED',1);
    await f.ask('我已经回到了最早晾账页的那家店。');
    assert.equal(f.read().point.id,'ridge');
    f.app.dispose();
});
test('明确地名比历史暗示优先，未知新地点与他人口述都不能触发本地补位',async()=>{
    const f=await run();await f.ask('去认药。');await f.tell('竹青药房的店门开着。南星一进门就打了个喷嚏。');
    assert.equal(f.read().point.id,'inn');assert.deepEqual(f.lookups,[]);
    await f.ask('他说了什么？');await f.tell('江晏说：“木棉药房的店门开着。南星一进门就打了个喷嚏。”');
    assert.equal(f.read().point.id,'inn');
    await f.ask('我在梧灯驿。');await f.tell(shopReply+'南星到了青帆渡。');
    assert.equal(f.read().point.id,'gate');f.app.dispose();
});
