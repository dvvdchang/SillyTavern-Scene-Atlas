import {test} from 'node:test';
import assert from 'node:assert/strict';
import {detect,sceneResult,variablePlace} from '../locate.js';
import {cityOf,rankMatches,splitPlace,searchParams} from '../places.js';
import {tileSource,layerGroup,preferences} from '../layers.js';
import {nearest,tileWindow,formatFacts,createEnvironment} from '../environment.js';
import {summary} from '../geo.js';
import {host} from './host.js';
import {session,KEY} from '../session.js';
import Pbf from '../vendor/pbf.js';

const cases=[
['到达',true,'我已经到达了上海虹桥站。','上海虹桥站'],
['到达',true,'我从上海南站出来。','上海南站'],
['到达',false,'你拖着行李箱走进了上海南站。','上海南站'],
['到达',true,'我在北京南站下车，准备找一家餐馆。','北京南站'],
['到达',false,'你站在人民广场。','人民广场'],
['到达',false,'南星终于抵达新宿站。','新宿站'],
['多地',false,'你从上海虹桥站出来，经过人民广场，最后抵达上海南站。朋友说，明天再去杭州东站。','上海南站'],
['多地',true,'我从上海南站出发，经人民广场换乘，最终抵达上海虹桥站。朋友去了南京南站。','上海虹桥站'],
['多地',false,'下午四点，南星和小岑从上海南站出发，途经徐家汇，最后在人民广场下车。','人民广场'],
['多地',false,'你走出了上海站。半小时后，出租车把你送到了上海虹桥站。','上海虹桥站'],
['多地',false,'【当前位置：上海南站】\n你坐上地铁，经过人民广场。你抵达了上海虹桥站。','上海虹桥站'],
['多地',true,'我先到了人民广场，又去了外滩，最后在豫园停下。','豫园'],
['排除',true,'我明天去上海南站。',''],
['排除',false,'小岑抵达上海站，拿出手机给你发消息。',''],
['排除',false,'你想起了去年曾在北京南站下车的事。',''],
['排除',false,'你到了上海南站吗？',''],
['排除',true,'我坐上了开往杭州东站的列车，还没到站。',''],
['排除',true,'你到了上海虹桥站，我还在家里。',''],
['易混',false,'你已经到了中央公园。','中央公园'],
['易混',true,'我到上海市黄浦区人民广场了。','上海市黄浦区人民广场'],
['易混',true,'我现在在虹桥火车站。','虹桥火车站'],
['易混',true,'我现在就在上海虹桥站。','上海虹桥站'],
['易混',false,'两小时后，列车驶入杭州东站，你下了车。','杭州东站'],
['易混',true,'我从东京站出来，新宿站只是明天的计划。','东京站'],
['长段',false,'你走出了上海站。'+'雨还在下。'.repeat(1250)+'你抵达了上海南站。明天再去北京站。','上海南站'],
['长段',false,'你到了上海南站。'+'雨还在下。'.repeat(1250),'上海南站'],
['长段',false,'你在上海南站。'+'雨还在下。'.repeat(800)+'途经人民广场，最终抵达上海虹桥站。','上海虹桥站'],
['长段',false,'【当前位置：南京南站】'+'雨还在下。'.repeat(300)+'你抵达了上海南站。','上海南站'],
];

test('多地名、长段、说话人、计划和否定等 28 条正文样本',()=>{
    for(const [group,is_user,mes,expected] of cases){
        assert.equal(detect({mes,is_user},'南星'),expected, group+' '+mes.slice(-55));
    }
});

test('额外表达与反例，旁人的目的地不能覆盖玩家',()=>{
    const examples=[
        ['我和阿蓝从北京站出发，经西直门换乘，最后抵达北京北站。','北京北站'],
        ['我从苏州站出发，经过观前街，最终在拙政园下车。','拙政园'],
        ['我已经抵达南京站。随后，我们决定去杭州站。','南京站'],
        ['我到了南京站。她途经无锡，最终抵达上海站。','南京站'],
        ['我刚上车，列车还没到西安站。',''],
        ['我想知道如何从南京站去杭州站。',''],
        ['你从上海站出发，途经无锡，抵达南京南站。',''],
        ['我已经到杭州站了吗？',''],
    ];
    for(const [mes,expected] of examples)assert.equal(detect({mes,is_user:true}),expected,mes);
});

const origin={name:'上海虹桥站',lat:31.196117,lon:121.31611,area:'中国 · 上海市 · 闵行区',type:'station'};
const plaza={name:'人民广场',lat:31.232,lon:121.47,city:'上海市',area:'上海市 · 黄浦区',type:'park'};
test('拆分城市、行政区和地名，完整站名保持不变，上次坐标只作偏好',()=>{
    assert.equal(cityOf(origin),'上海');
    assert.equal(splitPlace('上海人民广场',origin).query,'上海 人民广场');
    assert.equal(splitPlace('上海市黄浦区人民广场').query,'上海 黄浦区 人民广场');
    assert.equal(splitPlace('上海南站').query,'上海南站');
    assert.equal(searchParams('人民广场',origin).lon,'121.316');
    assert.equal(searchParams('杭州东站',origin).lon,undefined);
    assert.equal(searchParams('北京天安门',origin).lon,undefined);
    assert.equal(searchParams('人民广场').lat,undefined);
});
test('同名地点类型优先，防止错误城市、停车场、地铁站自动命中广场',()=>{
    const subway={...plaza,type:'station'},parking={...plaza,type:'parking'};
    const list=[subway,parking,plaza,{...plaza,lon:plaza.lon+.00001}];
    const pick=rankMatches('上海人民广场',list,origin);
    assert.equal(pick.auto.type,'park');
    assert.equal(pick.candidates.length,3);
    assert.equal(rankMatches('人民广场',[subway,parking],origin).auto,null);
    assert.equal(rankMatches('北京市人民广场',[plaza],origin).auto,null);
    assert.equal(rankMatches('人民广场',[plaza,{...plaza,lat:30.2}],origin).auto,null);
    assert.equal(rankMatches('杭州东站',[{...plaza,type:'train_station',name:'杭州东',lat:30.3}],origin).auto,null);
    assert.equal(rankMatches('杭州东站',[{...plaza,type:'train_station',name:'杭州东',lat:30.3}]).auto?.name,'杭州东站');
});
test('别名只在当前聊天可见，正文、回合标记、变量均可命中，不送别名查地名',async()=>{
    const ctx=host(),requests=[];let view;
    const app=session(()=>ctx,{clear(){},async search(q){requests.push(q);return []},async nearby(){return []}},s=>view=s);
    await app.set('enabled',true);await app.setPoint(origin);
    assert.equal(app.addAlias('家'),'');assert.ok(app.addAlias('家'));assert.ok(app.addAlias('原地'));
    assert.equal(sceneResult({mes:'正文\n<SceneLocation>家</SceneLocation>'},['家']).name,'家');
    assert.equal(variablePlace({当前位置:'家'},['家']),'家');
    const meta=structuredClone(ctx.chatMetadata);
    await ctx.change('B');await app.set('enabled',true);await ctx.add('我回家了。',true);
    assert.equal(view.aliases.length,0);assert.equal(view.point,undefined);
    await ctx.change('A');ctx.chatMetadata=meta;await ctx.eventSource.emit('CHAT_CHANGED');
    await app.setPoint(plaza);await ctx.add('明天我想回家。',true);
    assert.equal(view.point.name,'人民广场');await ctx.add('我回家了。',true);
    assert.equal(view.point.name,'上海虹桥站');assert.match(view.source,/家/);
    assert.deepEqual(requests,[]);
    app.removeAlias('家');assert.equal(ctx.chatMetadata[KEY].aliases.length,0);
    app.dispose();
});
test('多边形内外与孔洞、线段垂足、方位和跨日期变更线图块范围',()=>{
    const square=(d)=>[{x:-d,y:-d},{x:d,y:-d},{x:d,y:d},{x:-d,y:d}];
    assert.equal(nearest([square(10)],0,0,true).inside,true);
    assert.equal(nearest([square(10),square(2)],0,0,true).inside,false);
    assert.deepEqual(nearest([[{x:-6,y:-4},{x:6,y:-4}]],0,0),{inside:false,distance:4,direction:'北'});
    for(const lat of [0,31,75,85])for(const lon of [-180,179.99,121.123]){
        const win=tileWindow({lat,lon},30000);
        assert.equal(win.radius,1000);
        assert.ok(win.tiles.length>0&&win.tiles.length<=4);
        assert.ok(win.tiles.every(t=>t.x>=0&&t.x<2**t.z&&t.y>=0&&t.y<2**t.z));
    }
});
test('矢量图块能独立读出铁路，重复读取复用缓存，强制刷新重查',async()=>{
    const w=new Pbf();
    w.writeMessage(3,(_,layer)=>{
        layer.writeStringField(1,'transportation');
        layer.writeMessage(2,(_,feature)=>{
            feature.writePackedVarint(2,[0,0]);feature.writeVarintField(3,2);
            feature.writePackedVarint(4,[9,0,0,10,8192,0]);
        });
        layer.writeStringField(3,'class');layer.writeMessage(4,(_,v)=>v.writeStringField(1,'rail'));
        layer.writeVarintField(5,4096);layer.writeVarintField(15,2);
    });
    const bytes=w.finish();let hits=0;
    const service=createEnvironment(async url=>{
        if(url.endsWith('planet'))return Response.json({tiles:['https://tiles.openfreemap.org/planet/test/{z}/{x}/{y}.pbf']});
        hits++;return new Response(bytes);
    });
    const pt={lat:0,lon:0},signal=new AbortController().signal;
    const data=await service.get(pt,500,signal);
    assert.equal(data.lines[0].text,'近旁 · 铁路');assert.equal(data.lines[0].caution,true);
    const first=hits;await service.get(pt,500,signal);assert.equal(hits,first);
    await service.get(pt,500,signal,{force:true});assert.equal(hits,first*2);
});
test('环境摘要与地点共用字数预算，提示通行限制时不假设路线',()=>{
    const lines=formatFacts(new Map([['water',{kind:'water',direction:'东',distance:125,name:'云江',caution:true}]]));
    const pois=[{name:'便利店',distance:41,direction:'南',kind:'商店'}];
    const text=summary(origin,pois,240,lines);
    assert.match(text,/云江/);assert.match(text,/核实/);
    assert.ok(summary(origin,pois,120,lines).length<=120);
    assert.match(summary(origin,pois,120,lines),/便利店/);
    assert.doesNotMatch(summary(origin,pois),/云江/);
});
test('环境可单独停发，旧定位的异步地理结果不可覆盖新位置',async()=>{
    let release;const ctx=host();let view;
    const app=session(()=>ctx,{clear(){},async nearby(){return []},
        environment(p){return p.name===origin.name?new Promise(r=>{release=r}):Promise.resolve({lines:[{text:'近旁 · 中山路'}]})}},s=>view=s);
    await app.set('enabled',true);
    const old=app.setPoint(origin);
    await app.setPoint(plaza);
    release({lines:[{text:'旧铁路'}]});await old;
    assert.match(ctx.prompt,/中山路/);assert.doesNotMatch(ctx.prompt,/旧铁路/);
    app.set('sendEnvironment',false);assert.doesNotMatch(ctx.prompt,/中山路/);assert.equal(view.facts.length,1);
    app.dispose();
});
test('地图图层和外部图源约束，聊天设置不能指定任意图源',()=>{
    assert.equal(layerGroup({'source-layer':'transportation',id:'road_major_rail'}),'transit');
    assert.equal(layerGroup({'source-layer':'waterway',id:'river'}),'water');
    assert.equal(preferences({base:'https://invalid.test',layers:{dots:false}}).base,'standard');
    assert.equal(preferences({base:'hybrid'}).base,'standard');
    assert.throws(()=>tileSource('javascript:alert(1)','测试'));
    assert.throws(()=>tileSource('https://sample.invalid/tile','测试'));
    assert.throws(()=>tileSource('https://u:p@sample.invalid/{z}/{x}/{y}','测试'));
    assert.throws(()=>tileSource('https://sample.invalid/{z}/{x}/{y}',''));
    assert.equal(tileSource('https://sample.invalid/{z}/{x}/{y}.png','署名').credit,'署名');
});
