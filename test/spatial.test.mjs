import {test} from 'node:test';
import assert from 'node:assert/strict';
import {relative,selectNearby,summary} from '../geo.js';
import {createRelief,decodeMeters,terrainProfile,terrainWindow} from '../relief.js';
import {relations,segmentHit,sceneGeometry} from '../spatial.js';
import {host} from './host.js';
import {session,KEY} from '../session.js';
import {worldData} from '../world.js';

const point={lat:31.24425,lon:121.48535,name:'南苏州路附近',area:'中国 · 上海市 · 黄浦区 · 外滩街道'};
const tower={lat:31.2463232,lon:121.485491,name:'上海大厦',kind:'住宿',type:'hotel'};
const bridge={lat:31.2453112,lon:121.4857514,name:'外白渡桥',kind:'地标',type:'attraction'};
const list=[...Array.from({length:11},(_,i)=>({name:'甲'+i+'店',lat:point.lat-(i+1)*.0001,lon:point.lon,kind:['商店','地标','餐饮','住宿','医疗','自然'][i%6]})),bridge,tower];
test('目的地优先，方位与区划压缩后保留，提到地名不等于抵达',()=>{
    const selected=selectNearby(point,list,500,4,[{is_user:true,mes:'我和她步行去上海大厦送还照片。途中风雨变大。'}]);
    assert.equal(selected[0].name,'上海大厦');assert.equal(selected[0].direction,'北');assert.ok(selected[0].focus);
    const rejected=selectNearby(point,list,500,1,'先不去上海大厦，去甲0店。');
    assert.notEqual(rejected[0].name,tower.name);
    assert.equal(selectNearby(point,list,80,4,'我去上海大厦。').some(p=>p.name===tower.name),false);
});
test('地表高程解码、负值、透明和无数据，方向盘只报告有依据的相对地势',()=>{
    assert.equal(decodeMeters(128,40,128,255),40.5);
    assert.equal(decodeMeters(127,254,0,255),-2);
    assert.equal(decodeMeters(0,0,0,255),null);
    assert.equal(decodeMeters(128,15,0,0),null);
    const p=terrainProfile(124,[110,90,70,95,110,135,140,260],500);
    assert.match(p.text,/海拔约125米/);assert.match(p.text,/西北.*高.*135米/);assert.match(p.text,/东.*低.*55米/);
    assert.doesNotMatch(terrainProfile(83,[88,81,82,80,82,86,79,80],500).text,/方向|更高|更低/);
    assert.equal(terrainProfile(null,[100,100],500),null);
});
test('高程读取有限、仅请求无身份的固定图块并复用缓存，掉线不编造高度',async()=>{
    for(const lat of [0,30,75,85])for(const lon of [-180,179.9999]) {
        const t=terrainWindow({lat,lon},30000);
        assert.ok(t.tiles.length>=1 && t.tiles.length<=4);
        assert.ok(t.tiles.every(x=>x.x>=0 && x.x<2**x.z && x.y>=0 && x.y<2**x.z));
    }
    const signal=new AbortController().signal;
    let calls=0;
    const service=createRelief(async (url,opt)=>{
        assert.match(url,/^https:\/\/s3\.amazonaws\.com\/elevation-tiles-prod\/terrarium\/\d+\/\d+\/\d+\.png$/);
        assert.equal(opt.credentials,'omit');assert.equal(opt.referrerPolicy,'no-referrer');assert.equal(opt.redirect,'error');
        calls++;return new Response('fixture',{headers:{'Content-Type':'image/png'}});
    },async()=>()=>120);
    const first=await service.get(point,500,signal);assert.equal(first.profile.center,120);
    const n=calls;assert.ok(n>0&&n<=4);await service.get(point,500,signal);assert.equal(calls,n);
    await service.get(point,500,signal,{force:true});assert.ok(calls>n);
    service.clear();
    const offline=createRelief(async()=>new Response(null,{status:503}));
    await assert.rejects(offline.get(point,500,signal));
});
test('跨河直线、同岸和邻近跨水桥位有区别，不把最近一座立交桥当作过河通道',()=>{
    assert.ok(segmentHit({x:0,y:0},{x:0,y:-230},{x:-200,y:-120},{x:200,y:-120}));
    assert.ok(!segmentHit({x:0,y:0},{x:0,y:120},{x:-200,y:-120},{x:200,y:-120}));
    const s=sceneGeometry(point,500);
    s.add('waterway',{class:'river',name:'苏州河'},[[{x:-400,y:-110},{x:300,y:-110}]],2);
    s.add('transportation',{class:'minor',brunnel:'bridge'},[[{x:38,y:-60},{x:38,y:-180}]],2);
    s.add('transportation',{class:'minor',brunnel:'bridge'},[[{x:0,y:20},{x:30,y:20}]],2);
    const links=s.relate(list);
    const r=relations(links,tower);
    assert.equal(r.water,'苏州河');assert.equal(r.bridge.name,'外白渡桥');
    assert.ok(!relations(links,list[0])?.water);
    assert.ok(!relations(links,bridge)?.water);
    const selected=selectNearby(point,list,500,4,'我和朋友去上海大厦。');
    for(const budget of [120,150,200,240,300,500]) {
        const bg=summary(point,selected,budget,[{kind:'water',text:'东北约130米 · 苏州河',caution:true}],{links});
        assert.ok(bg.length<=budget);assert.match(bg,/上海大厦.*北.*231米/);assert.match(bg,/苏州河/);
        assert.match(bg,/核实|待核/);assert.doesNotMatch(bg,/一定可通行|安全过桥/);
        if(budget>=150)assert.match(bg,/外白渡桥/);
    }
});
test('一键停发地理环境时仍保留已知地点，默认不访问高程服务，切卡不写入迟到的高程',async()=>{
    let release,calls=0,model;
    const ctx=host();
    const app=session(()=>ctx,{clear(){},nearby:async()=>[tower],environment:async()=>({radius:500,lines:[{text:'东侧河流',kind:'water'}]}),
        relief:async()=>{calls++;return new Promise(r=>{release=r})}},data=>model=data);
    await app.set('enabled',true);await app.setPoint(point);assert.equal(calls,0);
    app.set('infoWater',false);assert.doesNotMatch(ctx.prompt,/东侧河流/);
    app.set('infoWater',true);assert.match(ctx.prompt,/东侧河流/);
    const pending=app.set('elevation',true);assert.equal(calls,1);
    await ctx.change('B');release({profile:terrainProfile(900,[800,850,850],200)});await pending;
    assert.equal(ctx.prompt,'');assert.equal(model.elevation,false);
    await ctx.change('A');assert.doesNotMatch(ctx.prompt,/900米/);
    app.set('sendEnvironment',false);assert.doesNotMatch(ctx.prompt,/东侧河流/);assert.match(ctx.prompt,/上海大厦/);
    assert.ok(!JSON.stringify(ctx.chatMetadata[KEY]).includes('function'));
});

test('自制图上相同的玩家输入，交换方位和海拔后只由地图决定结果，关掉环境不报高程',async()=>{
    for(const sign of [1,-1]){
        const w=worldData({id:'world-cliff',name:'沧澜诸岛',width:2000,height:1400,widthKm:32,routes:[],places:[
            {id:'post',name:'雾川驿',kind:'住宿',x:.265,y:.47,elevationM:610,region:'郁林国 / 雾川郡'},
            {id:'camp',name:'鹿鸣哨',kind:'地标',x:.265+sign*.1,y:.47-sign*.14,elevationM:610+sign*280},
            {id:'bazaar',name:'松风集',x:.25,y:.4},
        ]});
        const ctx=host();let v;const calls=[];
        const app=session(()=>ctx,{clear(){},nearby(){calls.push('nearby')},relief(){calls.push('relief')}},s=>v=s);
        app.useWorld(w);await app.setPoint(w.places[0]);app.set('count',1);
        await ctx.add('我决定和江晏动身去鹿鸣哨，送一封信。',true);
        assert.equal(v.point.id,'post');
        assert.match(ctx.prompt,/雾川驿.*610米.*雾川郡/);assert.match(ctx.prompt,sign===1?/鹿鸣哨.*东北.*890米.*高280米/:/鹿鸣哨.*西南.*330米.*低280米/);
        app.set('sendEnvironment',false);assert.doesNotMatch(ctx.prompt,/海拔|郁林国|280米/);
        assert.deepEqual(calls,[]);app.dispose();
    }
});
test('地名信息为零海拔也有效，无海拔不可从底图猜，异常数值拒绝导入',()=>{
    const w={id:'world-zero',name:'港口',width:200,height:160,routes:[],places:[{id:'a',x:.6,y:.6,name:'旧灯塔',elevationM:0}]};
    assert.equal(worldData(w).places[0].elevationM,0);
    for(const bad of [Infinity,'500m',false,1e9]){w.places[0].elevationM=bad;assert.throws(()=>worldData(w))}
    delete w.places[0].elevationM;assert.equal(worldData(w).places[0].elevationM,null);
});
test('跨河关系不会越过发送选项，语义开关和眼前显示的底图彼此独立',async()=>{
    const others=()=>[tower,bridge];
    const ctx=host();let v;const app=session(()=>ctx,{
        clear(){},nearby:async()=>others(),environment:async()=>({radius:500,lines:[
            {kind:'watercourse',name:'苏州河',distance:110,direction:'北',text:'北约110米 · 苏州河'},
            {kind:'land',name:'林地',distance:0,inside:true,text:'所在范围 · 林地'},
        ],relate:()=>({'31.246323,121.485491':{water:'苏州河',bridge:{name:'外白渡桥',distance:124,direction:'北'}}})}),
        relief:async()=>({profile:terrainProfile(80,[10,100,160,85,50,50,90,90],400),heightAt:()=>120}),
    },s=>v=s);
    await app.set('enabled',true);await app.setPoint(point);app.set('count',1);
    await ctx.add('我去上海大厦。',true);await app.set('elevation',true);
    assert.match(ctx.prompt,/直线跨苏州河/);assert.match(ctx.prompt,/外白渡桥/);assert.match(ctx.prompt,/高约40米/);
    app.set('infoWater',false);assert.doesNotMatch(ctx.prompt,/苏州河|外白渡桥/);assert.match(ctx.prompt,/林地/);
    app.set('infoWater',true);app.set('infoRoads',false);assert.match(ctx.prompt,/苏州河/);assert.doesNotMatch(ctx.prompt,/外白渡桥/);
    app.set('infoTerrain',false);assert.doesNotMatch(ctx.prompt,/海拔|高约/);
    assert.equal(v.relief.center,80);
    app.set('sendEnvironment',false);assert.doesNotMatch(ctx.prompt,/苏州河|外白渡桥|海拔|林地/);
    assert.doesNotThrow(()=>structuredClone(ctx.chatMetadata));app.dispose();
});

test('明确朝向目标才提供相对左右，旁边地标不可被当成行程必经点',()=>{
    const origin={name:'山寺',lat:30,lon:120};
    const sites=[{name:'北高峰',lat:30.003,lon:119.996,kind:'自然'},{name:'华严殿',lat:30,lon:120.0004,kind:'地标'}];
    const selected=selectNearby(origin,sites,1000,3,'我去北高峰。');
    const text=summary(origin,selected,220);
    assert.match(text,/北高峰.*西北/);
    assert.match(text,/面向目标.*右后.*华严殿/);
    assert.match(text,/未必途经|不代表途经|仅作参照/);
    assert.doesNotMatch(summary(origin,selectNearby(origin,sites,1000,3),220),/右后/);
});
test('跨河目标、桥位和河道不复用彼此的方向，不把水道中心线当作岸边',()=>{
    const selected=selectNearby(point,[tower,bridge],500,3,'步行去上海大厦。');
    const output=summary(point,selected,240,[
        {name:'苏州河',kind:'watercourse',distance:129,direction:'东北',axis:'东西',text:'水道线'},
        {name:'河流',kind:'water',distance:72,direction:'东北',text:'水边'},
    ],{links:{'31.246323,121.485491':{water:'苏州河',bridge:{name:'外白渡桥',direction:'北',distance:124}}}});
    assert.match(output,/上海大厦.*正北.*231米/);assert.match(output,/直线跨苏州河/);
    assert.equal(output.match(/外白渡桥/g)?.length,1);assert.match(output,/局部东西走向/);
    assert.doesNotMatch(output,/东北约129米苏州河/);
});

test('长回复漏标且正文暗示已经进了目标建筑时暂停旧背景，只提供已知目标供人确认',async()=>{
    const ctx=host();ctx.name1='南星';let v;let geocodes=0;
    const app=session(()=>ctx,{clear(){},nearby:async()=>[tower,bridge],search:async()=>{geocodes++;return []}},s=>v=s);
    await app.set('enabled',true);await app.setPoint(point);app.set('marker',true);
    await ctx.add('我和她一起步行去上海大厦还照片。我们现在就走。',true);
    await ctx.add('旧伞在桥头翻了过来。过了桥，上海大厦的褐色大楼从雨里显了出来。大堂里暖气开得足。她余光瞥见南星坐在旁边，没怎么说话。');
    assert.equal(ctx.prompt,'');assert.equal(v.awaiting,tower.name);assert.equal(v.point.name,point.name);
    assert.deepEqual(v.results.map(p=>p.name),[tower.name]);assert.equal(geocodes,0);
    assert.equal(v.journey.stops.length,1);
    ctx.chat[1].swipe_id=1;ctx.chat[1].mes='雨还在下，她隔着河望着上海大厦。';
    await ctx.eventSource.emit('MESSAGE_SWIPED',1);assert.equal(v.awaiting,'');assert.match(ctx.prompt,/南苏州路/);
    app.dispose();
});
test('猜测、否定、单独提到目标或只有同伴进入不触发待确认',async()=>{
    for(const [q,r] of [
        ['我不去上海大厦。','上海大厦的大堂里，南星坐在旁边。'],
        ['我去上海大厦。','上海大厦的大堂里，林汐坐在沙发上，南星还没到。'],
        ['我陪她步行去上海大厦。','她说：“上海大厦的大堂里，南星坐在旁边。”'],
        ['我准备去上海大厦。','她想象着上海大厦的大厅，南星坐在旁边。'],
        ['我和她一起去上海大厦。','她在河边遥望上海大厦，南星坐在栏杆边。'],
    ]){
        const ctx=host();ctx.name1='南星';let v;
        const app=session(()=>ctx,{clear(){},nearby:async()=>[tower,bridge]},s=>v=s);
        await app.set('enabled',true);await app.setPoint(point);app.set('marker',true);await ctx.add(q,true);await ctx.add(r);
        assert.equal(v.awaiting,'',r);app.dispose();
    }
});

test('多层站区重复的平面相交提示只写一次，保留各个方向的周边地点',()=>{
    const entries=list.slice(0,5).map(p=>({...p,...relative(point,p)}));
    const links=Object.fromEntries(entries.map(p=>[p.lat.toFixed(6)+','+p.lon.toFixed(6),{rail:true}]));
    const text=summary(point,entries,240,[{kind:'area',name:'铁路用地',inside:true,distance:0,text:'铁路用地'}],{links});
    assert.equal(text.match(/通行须核实/g)?.length,1);
    assert.match(text,/平面相交/);
    for(const p of entries)assert.ok(text.includes(p.name));
    assert.doesNotMatch(text,/堵死|禁止通行|必须改道/);
});
