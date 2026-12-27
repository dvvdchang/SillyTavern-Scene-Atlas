import {test} from 'node:test';
import assert from 'node:assert/strict';
import {worldData, nearbyWorld, worldSummary, knownPlaces} from '../world.js';
import {selectNearby, summary} from '../geo.js';
import {host} from './host.js';
import {groupSites} from '../world-view.js';
import {session} from '../session.js';
import {detectScene, possibleArrival} from '../locate.js';
import {readSceneTag, hideSceneTag} from '../scene-tag.js';

const closed='驿东的榆木桥被洪水冲断，禁止上桥。去鹿鸣哨只能从北面的青桐渡乘船过河。';
const open='北面的青桐渡已经停航。去鹿鸣哨只能走驿东的榆木桥过河，行人可以通过。';
const prompt='我把那封信交给江晏，背起木匣，招呼他现在就和我动身去鹿鸣哨，把信交给值守的人。';
function map(note=closed) {
    return worldData({id:'world-narrative',name:'苍梧郡',width:2000,height:1400,widthKm:25,
        places:[
            {id:'post',name:'雾川驿',x:.233,y:.45,kind:'住宿',region:'雾川谷地',elevationM:100,note},
            {id:'fort',name:'鹿鸣哨',x:.36,y:.378,kind:'地标',elevationM:290},
            {id:'bridge',name:'榆木桥',x:.282,y:.45,kind:'交通',elevationM:95},
            {id:'ferry',name:'青桐渡',x:.23,y:.36,kind:'渡口',elevationM:90},
            {id:'secret',name:'沉钟遗址',x:.70,y:.46,hidden:true},
        ],routes:[]});
}
async function run(w=map()){
    const ctx=host();ctx.name1='南星';
    const calls=[];let state;
    const app=session(()=>ctx,{clear(){},nearby:async q=>{calls.push(q);return[]},search:async q=>{calls.push(q);return[]}},v=>state=v);
    app.useWorld(w);await app.setPoint(w.places[0]);
    return {app,ctx,view:()=>state,calls};
}
const turn=()=>new Promise(r=>setTimeout(r,0));
test('在地通行注记必须随目标送出。闭桥和停船不能产生相同的提示',async()=>{
    const samples=[];
    for (const note of [closed,open]){
        const {app,ctx,view,calls}=await run(map(note));
        await ctx.add(prompt,true);assert.equal(view().point.id,'post');assert.equal(view().selected[0].id,'fort');assert.ok(view().selected[0].focus);
        for(const limit of [120,150,200,240,300,400,500]){
            app.set('budget',limit);assert.ok(ctx.prompt.length<=limit,ctx.prompt);
            assert.match(ctx.prompt,/鹿鸣哨/);assert.match(ctx.prompt,/通行/);
            if(note===closed){assert.match(ctx.prompt,/禁止上桥/);assert.match(ctx.prompt,/青桐渡乘船/);}
            else {assert.match(ctx.prompt,/已经停航/);assert.match(ctx.prompt,/行人可以通过/);}
        }
        samples.push(ctx.prompt);
        app.set('sendEnvironment',false);assert.doesNotMatch(ctx.prompt,/禁止上桥|已经停航|只能从/);
        assert.deepEqual(calls,[]);app.dispose();
    }
    assert.notEqual(...samples);
});
test('通行提示只取当前已知说明，不泄露隐藏目的地，也不把无关塔名塞回提示',async()=>{
    const w=map('白帆塔是往来船只的路标。禁止进入沉钟遗址。去鹿鸣哨须经榆木桥。');
    const {app,ctx}=await run(w);await ctx.add(prompt,true);
    assert.doesNotMatch(ctx.prompt,/白帆塔|沉钟遗址/);assert.match(ctx.prompt,/须经榆木桥/);
    assert.match(w.places[0].note,/沉钟遗址/);app.dispose();
});
test('保持目标方向和左右参照分离，面向东时北在左、南在右，翻转后对调',()=>{
    for(const flip of [1,-1]){
        const w=map('驿前有一棵树。');const [a,b,l,r]=w.places;
        b.x=.33;b.y=a.y;l.x=r.x=a.x;l.y=a.y-flip*.07;r.y=a.y+flip*.07;
        const items=nearbyWorld(w,a,knownPlaces(w,[a],false),1,6,'我面朝鹿鸣哨，请看看左边和右边的地标。');
        assert.equal(items[0].id,b.id);
        const text=worldSummary(w,a,items,240,true);
        assert.match(text,/鹿鸣哨.*东/);
        assert.match(text,flip>0?/左[^，。；\n]*榆木桥/:/右[^，。；\n]*榆木桥/);
        assert.match(text,flip>0?/右[^，。；\n]*青桐渡/:/左[^，。；\n]*青桐渡/);
    }
});
test('已识别的目标和同伴计划、出发地、途经点混杂时，最后提到的不是默认终点',()=>{
    const w=map(),a=w.places[0];
    for(const mes of ['我要去鹿鸣哨，朋友去青桐渡。','我去鹿鸣哨，途中可能经过榆木桥，明天去青桐渡。','我从小镇出发去鹿鸣哨，朋友说他要去青桐渡。','我们正对着鹿鸣哨，不打算去青桐渡。']){
        const points=nearbyWorld(w,a,w.places,.5,1,mes);
        assert.equal(points[0].id,'fort',mes);
        const ground=[{name:'鹿鸣哨',kind:'地标',lat:30.001,lon:100},{name:'青桐渡',kind:'交通',lat:30,lon:100.0002}];
        const actual=selectNearby({lat:30,lon:100,name:'起点'},ground,500,1,mes);
        assert.equal(actual[0].name,'鹿鸣哨',mes);
    }
    const duplicate={...w.places[1],id:'twice',x:.44};
    assert.ok(!nearbyWorld(w,a,[...w.places,duplicate],.5,6,prompt).some(p=>p.focus));
});
test('角色明确完成的共同移动能识别，目击、绕过、他人抵达、回忆和撤回不移动',()=>{
    const detect=mes=>detectScene({is_user:false,mes},'南星',['鹿鸣哨','雾川驿']);
    for(const text of [
        '太阳快落山时，南星和安然终于到了鹿鸣哨。','安然和南星一起走进鹿鸣哨。','你和同伴已经抵达鹿鸣哨。','南星跟在江晏身后走进鹿鸣哨。','你推开了鹿鸣哨的大门。','南星已经站在鹿鸣哨门前。','你走进了鹿鸣哨的大厅。','在鹿鸣哨的门口，南星把信递给守卫。',
    ])assert.equal(detect(text),'鹿鸣哨',text);
    for (const text of ['南星看见安然到了鹿鸣哨。','南星和安然还没到鹿鸣哨。','南星想象自己走进鹿鸣哨。','安然和同行的女孩到了鹿鸣哨。','南星从鹿鸣哨的门前经过。','南星绕过了鹿鸣哨。','南星到达了鹿鸣哨对面的旧旅馆。','南星到鹿鸣哨之前，还在等车。','“南星到了鹿鸣哨。”她猜测。','你抵达了鹿鸣哨。但这只是一场梦。']){
        assert.notEqual(detect(text),'鹿鸣哨',text);
    }
    assert.equal(detect('南星进了鹿鸣哨。后来你回到了雾川驿。'),'雾川驿');
});
test('自定义图与标记关闭时，漏掉终点但有明确在场线索，只列待确认，不写入新足迹',async()=>{
    const {app,ctx,view,calls}=await run();
    await ctx.add('我招呼安然和我现在就出发去鹿鸣哨。',true);
    await ctx.add('鹿鸣哨的旗杆从雾里露了出来。哨所门口的灯还亮着。'+'赵叔换上了旧衣。'.repeat(62)+'南星在院子里转了一圈，把相机架在柴垛上。');await turn();
    assert.equal(view().point.id,'post');assert.equal(view().awaiting,'鹿鸣哨');
    assert.equal(view().results[0].id,'fort');assert.equal(ctx.prompt,'');assert.equal(view().journey.unique,1);
    assert.deepEqual(calls,[]);
    app.keepPrevious();assert.equal(view().point.id,'post');assert.equal(view().awaiting,'');
});
test('错误地点不会仅因同伴、路牌、没进门或相同类别而出现待选项',()=>{
    const q={is_user:true,mes:'我现在就去鹿鸣哨。'};
    for (const mes of ['林汐走进鹿鸣哨的大堂。南星仍在河边等她。','鹿鸣哨的屋顶在雾里露出来，南星还没到门口。','南星看着鹿鸣哨门口，随后转身回了家。','鹿鸣哨门前响起铃声，守卫转身去开门。','林汐说：“我到了鹿鸣哨。南星在院子里转了一圈。”','他想象鹿鸣哨的院子里，南星坐在桌边。'])assert.equal(possibleArrival(q,{mes,is_user:false},'南星','鹿鸣哨'),false,mes);
});
test('角色草稿或代码示例不当成位置标记，末行标签允许全角空格和常见加粗',()=>{
    for (const value of ['<SceneLocation>鹿鸣哨</SceneLocation>','**<SceneLocation>鹿鸣哨</SceneLocation>**','　<SceneLocation>鹿鸣哨</SceneLocation>　']){
        const mes='剧情。\n'+value;
        assert.equal(readSceneTag({mes}),'鹿鸣哨');
        assert.equal(hideSceneTag(mes),'剧情。');
    }
    assert.equal(readSceneTag({mes:'示范\n~~~\n**<SceneLocation>鹿鸣哨</SceneLocation>**'}),'');
    assert.equal(readSceneTag({mes:'“<SceneLocation>鹿鸣哨</SceneLocation>”'}),'');
});

test('最长地名与迷雾叠加时保留完整目的地、方向和待核提示，绝不截断否定句',async()=>{
    const w=map('渡口现在关闭，'+ '水'.repeat(72)+'，不得通行。');
    const [post,fort]=w.places;
    post.name='甲'.repeat(30);fort.name='乙'.repeat(30);
    fort.x=post.x+.08;fort.y=post.y-.05;
    const {app,ctx}=await run(w);
    app.set('budget',120);app.set('fog',true);
    await ctx.add('我和朋友一起出发去'+fort.name+'。',true);
    assert.ok(ctx.prompt.includes(post.name)&&ctx.prompt.includes(fort.name),ctx.prompt);
    assert.match(ctx.prompt,/东北/);assert.match(ctx.prompt,/仅列[1-9]/);assert.match(ctx.prompt,/通行待核/);
    assert.doesNotMatch(ctx.prompt,/渡口现在关闭|水水/);assert.ok(ctx.prompt.length<=120);
    app.set('budget',500);assert.match(ctx.prompt,/不得通行/);
    app.dispose();
});
test('未揭开的地点带有限定条件时，整句收起，不把后半句当成本地的禁令',async()=>{
    const w=map('沉钟遗址周围，禁止通行。驿站后山有一棵老树。青桐渡今天停航。');
    const {app,ctx,view}=await run(w);
    await ctx.add(prompt,true);
    assert.doesNotMatch(ctx.prompt,/禁止通行|沉钟遗址/);assert.match(ctx.prompt,/青桐渡今天停航/);
    assert.match(view().point.note,/一棵老树/);app.dispose();
});
test('告别后的他人动作、假设、梦醒和代码块不自动更新玩家位置',()=>{
    for(const mes of ['南星和他告别后他才走进鹿鸣哨。','南星与她分开后她走进鹿鸣哨。','南星和江晏约好去鹿鸣哨。','南星想象鹿鸣哨的大门，南星推开了鹿鸣哨的大门。','南星到了鹿鸣哨。她醒了，原来只是个梦。','南星到了鹿鸣哨。但这一切只是幻觉。','~~~示例\n南星到了鹿鸣哨。\n~~~','<reasoning>南星到了鹿鸣哨。</reasoning>雨还在下。']){
        assert.equal(detectScene({mes,is_user:false},'南星',['鹿鸣哨']),'',mes);
    }
    assert.equal(detectScene({mes:'南星抵达雾川驿。南星抵达鹿鸣哨。她醒了，原来只是一场梦。'},'南星',['雾川驿','鹿鸣哨']),'雾川驿');
});
test('山顶场景只在玩家明确动身且有在场动作时提请确认，保留引用和远观的区别',()=>{
    const q='我对她说：「咱们现在就走去柏山峰。」我陪她从这里动身。';
    const r='爬过最后一截石阶。柏山峰顶的旗子在大风中打卷。山顶的石桌旁，南星扶着膝盖喘了两口气。';
    const check=(a,b)=>possibleArrival({mes:a,is_user:true},{mes:b,is_user:false},'南星','柏山峰');
    assert.equal(check(q,r),true);
    assert.equal(check('我和她一起动身去柏山峰。','柏山峰的顶是一块平台。山顶的风卷起了衣摆。南星举起相机。'),true);
    for(const a of ['她说：“咱们去柏山峰。”我摇头。','我回忆起昨天招呼她：“咱们现在就去柏山峰。”','我问他：“现在去柏山峰？”','我还没有去柏山峰。','她要去柏山峰，我留在家里。','我要去柏山峰，但最后取消了行程。'])assert.equal(check(a,r),false,a);
    for(const b of ['山脚远望柏山峰顶的旗子。南星举起相机。','想象中的柏山峰顶景色很美，南星举起相机。','她已经到了柏山峰顶。南星还在山下，举起相机。','柏山峰顶据说有座塔，南星坐在山脚。','柏山峰顶的旗子已经能看见了，南星坐在缆车里。','路牌指向柏山峰顶。南星在亭子里坐下。'])assert.equal(check(q,b),false,b);
});

test('跨河时短预算也先保住通行风险，地势和区划不得挤掉这条提示',()=>{
    for(const len of [3,16,30,34]){
        const start={lat:31,lon:120,name:'甲'.repeat(len),area:'长河市东城街道',detail:'车站东出口'};
        const goal={lat:31.003,lon:120.001,name:'乙'.repeat(Math.min(30,len)),kind:'地标'};
        const near=selectNearby(start,[goal],500,1,'我们现在就动身去'+goal.name);
        const opts={relief:{center:10,text:'地表海拔约10米'},links:{'31.003000,120.001000':{
            rise:55,water:'小青河',rail:true,bridge:{name:'松桥',distance:225,direction:'西北'}}}};
        for (const budget of [120,135,160,180,240,500]) {
            const text=summary(start,near,budget,[],opts);
            assert.ok(text.length<=budget&&text.includes(start.name)&&text.includes(goal.name),text);
            assert.match(text,/通行须核实/);assert.match(text,/直线跨(?:小青河|水)/);
            if(budget>=240)assert.match(text,/松桥.*开闭未知/);
            assert.doesNotMatch(summary(start,near,budget,[],{...opts,infoWater:false}),/小青河|松桥|直线跨水/);
        }
    }
});

test('多目标的主语归属明确，收件人独自出发、途经点和否定反问不抢玩家目标',()=>{
    const w=map();
    const picked=s=>nearbyWorld(w,w.places[0],w.places,1,5,s).find(p=>p.focus)?.name;
    for(const mes of [
        '我和阿碧一起步行去鹿鸣哨。另一路的小林去青桐渡。',
        '我要去鹿鸣哨，阿华去青桐渡。','我去鹿鸣哨，小桃面朝青桐渡。',
        '我往鹿鸣哨走，中途会到青桐渡接她。','先去青桐渡，再去榆木桥，最后到鹿鸣哨。',
        '我先去青桐渡，随后改去鹿鸣哨。','我打算去青桐渡，不对，我决定改去鹿鸣哨。',
    ])assert.equal(picked(mes),'鹿鸣哨',mes);
    for (const mes of ['我不准备去青桐渡。','我不打算前往青桐渡。','我不再去青桐渡。','我从青桐渡出发。','我昨天去了青桐渡。'])assert.equal(picked(mes),undefined,mes);
});
test('其他场所的动作、远望和剩余路程都不构成目标在场证据',()=>{
    const user={mes:'我现在就去青螺湾。',is_user:true};
    for(const mes of ['南星远远看见青螺湾的大堂，南星坐在对面。','青螺湾的院内还亮着灯。南星坐在码头等船。','到青螺湾还有五公里。老店的大堂里坐着人，南星坐在一角。','青螺湾的大堂在维修，南星坐在旅馆里喝茶。','青螺湾的大堂里，阿碧正在办入住。南星坐在家里喝茶。','阿碧走进青螺湾的大堂。南星在另一家旅馆的大堂落座。','相片里的青螺湾的大堂很宽敞，南星站在画框前。']){
        assert.equal(possibleArrival(user,{mes,is_user:false},'南星','青螺湾'),false,mes);
    }
});
test('后续再次上车保持途中，先到再折返以最后明确的动作结算',()=>{
    const read=mes=>detectScene({mes,is_user:false},'南星',['青螺湾','山茶桥','石竹岭']);
    assert.equal(read('南星和阿碧到了青螺湾。南星又踏上了开往石竹岭的火车。'),'途中');
    assert.equal(read('南星和阿碧到了青螺湾。阿碧又踏上了开往石竹岭的火车。'),'青螺湾');
    assert.equal(read('南星到了青螺湾。南星转身回了山茶桥。'),'山茶桥');
    assert.equal(read('南星和阿碧一道到了青螺湾。南星随后折返回山茶桥。'),'山茶桥');
    assert.equal(read('抵达青螺湾后，南星把外套递给了阿碧。'),'青螺湾');
    assert.equal(read('如果抵达青螺湾后，南星把外套递给阿碧会怎样？'),'');
    assert.equal(read('阿碧抵达青螺湾后，南星把外套递给了小赵。'),'');
});

test('指定观察一侧或两侧时，最近的正前方同类地点不能挤掉左右地标',()=>{
    const sites=[['青盐塔',9,0],['左岸亭',0,5],['灰松亭',0,-6],['同向路牌',1,0],['同向茶舍',2,0],['背后钟楼',-3,0],['松树岗',6,6],['榕树岗',-6,-6]];
    const origin={name:'中庭',lat:31,lon:121},post={id:'o',name:'中庭',x:.5,y:.5};
    const earth=sites.map(([name,x,y])=>({name,lat:31+y/10000,lon:121+x/10000,kind:'地标'}));
    const w=worldData({id:'world-direction',name:'遗城',width:1000,height:1000,widthKm:1,
        places:[post,...sites.map(([name,x,y],i)=>({name,id:'i'+i,x:.5+x/100,y:.5-y/100}))]});
    for(const [request,pairs] of [
        ['左边有什么？',[['左','左岸亭']]],['右手边呢？',[['右','灰松亭']]],
        ['左前方和右后方呢？',[['左前','松树岗'],['右后','榕树岗']]],
        ['让我看看身后。',[['后','背后钟楼']]],['我左右两侧有什么？',[['左','左岸亭'],['右','灰松亭']]],
    ]){
        const s='我正面朝青盐塔，'+request,n=pairs.length+1;
        const actual=selectNearby(origin,earth,500,n,s);
        const local=nearbyWorld(w,post,w.places,1,n,s);
        for(const text of [summary(origin,actual,240),worldSummary(w,post,local,240)]) {
            assert.match(text,/青盐塔/);
            for(const [side,name] of pairs)assert.match(text,new RegExp(side+'方[^\\n]*'+name));
            assert.doesNotMatch(text,/同向路牌|同向茶舍/);
        }
    }
    const unknown='看我左手边。';
    assert.doesNotMatch(summary(origin,selectNearby(origin,earth,500,6,unknown),240),/面向目标/);
    assert.doesNotMatch(worldSummary(w,post,nearbyWorld(w,post,w.places,1,6,unknown),240),/面向目标/);
});

test('长文在入口发生当面交接才可询问，只有门口、收件人或其他人在场时不推断',()=>{
    const user={mes:'我和朋友一起动身去清圆会馆。',is_user:true};
    const testHere=mes=>possibleArrival(user,{mes,is_user:false},'南星','清圆会馆');
    for (const mes of ['走近清圆会馆，门口有个值班人。南星走上前，把信封递给值班人。','清圆会馆的入口处站着门卫，南星出示了门票。','清圆会馆不大。正门前，南星按了门铃。'])assert.equal(testHere(mes),true,mes);
    for(const mes of ['在路上远眺清圆会馆，门口有保安。南星递给他门票。','清圆会馆门口有保安。阿毅出示了门票，南星还在旅店。','清圆会馆离这里很远。杂货店门口，南星把钱递给老板。','清圆会馆的招牌越来越近。半路遇到旅店，门口的老板招呼两人，南星递给他一张纸。','南星翻看清圆会馆的照片。门口有一个老人，南星把照片递给了同伴。'])assert.equal(testHere(mes),false,mes);
});

test('只在玩家点识别时找回前一步的明确目标，不写到访、不停发背景、允许取消',async()=>{
    const {app,ctx,view,calls}=await run();
    await ctx.add('我把信揣好，招呼江晏：「咱们动身去鹿鸣哨。」',true);
    await ctx.add('半个时辰过去了。一个穿旧棉甲的人慢慢抬起手。守卫接过信，细看封蜡。');
    const before=ctx.prompt;assert.match(before,/当前位置：雾川驿/);assert.equal(view().results.length,0);
    await app.scan(false,true);
    assert.deepEqual(view().results.map(p=>p.name),['鹿鸣哨']);
    assert.match(view().status,/目的地.*未确认抵达/);assert.equal(view().journey.unique,1);
    assert.equal(view().awaiting,'');assert.equal(ctx.prompt,before);assert.deepEqual(calls,[]);
    app.dismiss();assert.equal(view().results.length,0);assert.equal(ctx.prompt,before);
    await app.scan(false,true);await app.setPoint(view().results[0]);
    assert.equal(view().journey.unique,2);assert.match(ctx.prompt,/当前位置：鹿鸣哨/);
    app.dispose();
});
test('手动识别尊重原地标记和明确未到，不能从计划中找出隐藏地点或旁人目标',async()=>{
    for(const [q,r] of [
        ['我现在去鹿鸣哨。','我等着。\\n<SceneLocation>原地</SceneLocation>'],
        ['我现在去鹿鸣哨。','南星还没到，身边是一片密林。'],
        ['我现在去鹿鸣哨。',''],['我现在去沉钟遗址。','前面是个破木门。'],
        ['我留在这里，他去鹿鸣哨。','他到了。'],['我明天准备去鹿鸣哨。','天已经黑了。'],
        ['我回忆起昨天招呼朋友：“咱们动身去鹿鸣哨。”','门开着。'],
    ]) {
        const {app,ctx,view,calls}=await run();app.set('marker',true);
        await ctx.add(q,true);await ctx.add(r.replace('\\n','\n'));await app.scan(false,true);
        assert.deepEqual(view().results,[],q+r);assert.equal(view().point.id,'post');assert.deepEqual(calls,[]);app.dispose();
    }
});

test('手动找回的目的地跟随当前楼层，改写或新增消息后失效，现实图不发起猜测查询',async()=>{
    const ctx=host();ctx.name1='南星';const calls=[];let state;
    const app=session(()=>ctx,{clear(){},nearby:async()=>[{lat:31.003,lon:120.001,name:'清圆会馆',kind:'地标'}],
        search:async q=>{calls.push(q);return[]}},v=>state=v);
    await app.set('enabled',true);await app.setPoint({lat:31,lon:120,name:'青云巷'});
    const before=ctx.chat.length;
    await ctx.add('我现在动身去清圆会馆。',true);await ctx.add('茶已经凉了，天色也暗了下来。');
    await app.scan(false,true);
    assert.deepEqual(state.results.map(p=>p.name),['清圆会馆']);assert.equal(state.awaiting,'');
    ctx.chat[before].mes='我留在这里。';await ctx.eventSource.emit('MESSAGE_EDITED',before);
    assert.deepEqual(state.results,[]);assert.match(ctx.prompt,/青云巷/);
    await ctx.add('我现在动身去清圆会馆。',true);await ctx.add('门开了。');await app.scan(false,true);
    assert.equal(state.results.length,1);await ctx.add('我看看天色。',true);assert.deepEqual(state.results,[]);
    assert.equal(state.journey.unique,1);assert.deepEqual(calls,[]);app.dispose();
});
test('已在等待核实的候选可以通过手动识别重新展开，继续暂停旧背景',async()=>{
    const {app,ctx,view}=await run();
    await ctx.add('我和她动身去鹿鸣哨。',true);await ctx.add('鹿鸣哨的大堂里没有人，南星坐在门边。');
    app.dismiss();assert.equal(view().results.length,0);await app.scan(false,true);
    assert.deepEqual(view().results.map(p=>p.name),['鹿鸣哨']);assert.equal(ctx.prompt,'');app.dispose();
});

test('通行说明保留后一句的修正和限定时间，避免只送出过期的封路消息',async()=>{
    const {app,ctx}=await run(map('榆木桥上周冲断了。昨天已经修好。青桐渡夜间停航。天亮后恢复。白帆塔上养着一群鸽子。'));
    await ctx.add(prompt,true);
    assert.match(ctx.prompt,/榆木桥上周冲断了。昨天已经修好。青桐渡夜间停航。天亮后恢复。/);
    assert.doesNotMatch(ctx.prompt,/白帆塔|鸽子/);
    app.dispose();
});
test('最大地图重复别名时不强选同名目标，完整独有名称优先于短名和别名',()=>{
    const w=map();const p=w.places[0];
    const many=Array.from({length:499},(_,i)=>({...w.places[1],name:'盐湖'+i,id:'n'+i,x:.35+i/1000,aliases:['盐湖','北湾']}));
    const wanted=(s)=>nearbyWorld(w,p,many,1,4,s).find(a=>a.focus)?.name;
    assert.equal(wanted('北湾'.repeat(700)+'，我动身去北湾。'),undefined);
    assert.equal(wanted('我动身去盐湖403。'),'盐湖403');
    assert.equal(wanted('我准备去盐湖4，不过现在我改去盐湖403。'),'盐湖403');
});

test('高密度图合并重叠的屏幕点，优先保留当前位置，缩放后拆分且不丢坐标',()=>{
    const pins=Array.from({length:500},(_,i)=>({p:{id:i},at:{x:i%25*13,y:Math.floor(i/25)*13}}));
    const packed=groupSites(pins);
    assert.ok(packed.length<100);
    assert.deepEqual(packed[0].members[0],pins[0].p);
    assert.equal(new Set(packed.flatMap(g=>g.members.map(p=>p.id))).size,500);
    const large=pins.slice(0,20).map(({p,at})=>({p,at:{x:at.x*5,y:at.y*5}}));
    assert.equal(groupSites(large).length,20);
    assert.equal(groupSites([large[0],{p:{id:'overlap'},at:large[0].at}]).length,1);
    assert.ok(pins.every(p=>!('members' in p)));
});
test('展开密集地点时只列可见标注，不改变足迹、模型背景或向外查图',async()=>{
    const {app,ctx,view,calls}=await run();
    const before=ctx.prompt;app.showSites(['post','fort','bridge','secret','bridge']);
    assert.deepEqual(view().results.map(p=>p.id),['post','fort','bridge']);
    assert.equal(view().point.id,'post');assert.equal(view().journey.unique,1);
    assert.equal(ctx.prompt,before);assert.deepEqual(calls,[]);
    app.set('fog',true);
    assert.deepEqual(view().results,[]);
    app.showSites(['secret','fort','post','bridge']);assert.deepEqual(view().results.map(p=>p.id),['post','bridge']);
    app.dismiss();assert.deepEqual(view().results,[]);app.dispose();
});
