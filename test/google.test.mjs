import {test} from 'node:test';
import assert from 'node:assert/strict';
import {googleSource} from '../google.js';
import {preferences} from '../layers.js';

const cfg={zoom:14,north:30.25,south:30.2,west:121.33,east:121.38};
const key='offline-only-session-key';
const signal=()=>new AbortController().signal;
const session=()=>({expiry:String(Math.round(Date.now()/1000)+7200),session:'signed-test-session',tileWidth:512,tileHeight:512});
const data={copyright:'测试影像署名',maxZoomRects:[{north:32,south:28,east:122,west:121,maxZoom:15}]};
const response=data=>new Response(JSON.stringify(data));
function lab(){
    const calls=[];
    const source=googleSource(async(url,opt)=>{
        calls.push([url,opt]);
        if(url.pathname==='/v1/createSession')return response(session());
        if(url.pathname==='/tile/v1/viewport')return response(data);
        if(url.pathname.startsWith('/v1/2dtiles/'))return new Response('fixture',{headers:{'Content-type':'image/png'}});
        throw Error('unknown endpoint');
    });
    return {source,calls};
}
test('Google 卫星底图仅在主动配置后开放，不从导入设置读取付费服务或密钥',async()=>{
    const {source,calls}=lab();
    assert.equal(preferences({base:'google',key}).base,'standard');
    assert.throws(()=>source.configure('bad','CN',false,true));assert.equal(source.active,false);
    assert.throws(()=>source.configure(key,'CHINA',false,true));assert.equal(source.active,false);
    await assert.rejects(source.view(cfg,signal()));assert.deepEqual(calls,[]);
    source.configure(key,'cn',true,true);assert.equal(source.active,true);
    assert.ok(!JSON.stringify(source).includes(key));assert.equal(calls.length,0);
});
test('官方会话、视野和地图块请求分开，只发送视野参数。缩放上限与反经线按覆盖范围判断',async()=>{
    const {source,calls}=lab();source.configure(key,'cn',true,true);
    const view=await source.view(cfg,signal());
    assert.equal(view.credit,data.copyright);assert.equal(view.supports(30.21,121.37),true);
    const img=await view.tile(1234,7666,signal());assert.equal(img.type,'image/png');
    assert.equal(calls[0][0].pathname,'/v1/createSession');
    assert.deepEqual(JSON.parse(calls[0][1].body),{mapType:'satellite',region:'CN',language:'zh-CN',scale:'scaleFactor2x',highDpi:true,layerTypes:['layerRoadmap']});
    assert.deepEqual([...calls[1][0].searchParams.keys()].sort(),['east','key','north','session','south','west','zoom']);
    assert.equal(calls[2][0].pathname,'/v1/2dtiles/14/1234/7666');
    assert.equal(calls.length,3);assert.ok(calls.every(([url,opt])=>url.origin==='https://tile.googleapis.com'&&
        opt.credentials==='omit'&&opt.redirect==='error'&&opt.referrerPolicy==='strict-origin-when-cross-origin'));
    await assert.rejects(view.tile(-1,0,signal()));await assert.rejects(view.tile(99999,99999,signal()));assert.equal(calls.length,3);
    assert.ok(!(await source.view({...cfg,zoom:18},signal())).supports(30.22,121.36));
    await source.view({...cfg,east:-175,west:170},signal());
    assert.equal(calls.filter(([u])=>u.pathname==='/v1/createSession').length,1);
    source.clear();await assert.rejects(view.tile(1,1,signal()));assert.equal(source.active,false);
});
test('撤去密钥后即使会话迟到也不能载入旧视野，新密钥不会发送到旧视野',async()=>{
    let release;let n=0;
    const src=googleSource(()=>new Promise(resolve=>{release=resolve;n++}));
    src.configure(key,'CN',true,true);
    const first=src.view(cfg,signal());src.clear();src.configure(key+'b','CN',false,true);
    release(response(session()));await assert.rejects(first);assert.equal(n,1);
});
test('配额、授权、无署名和无效图片均失败关闭，不在错误中暴露密钥或上游正文',async()=>{
    for(const code of [400,403,429,500]){
        const src=googleSource(async()=>new Response('sensitive '+key,{status:code}));
        src.configure(key,'CN',false,false);
        await assert.rejects(src.view(cfg,signal()),err=>!err.message.includes(key)&&!err.message.includes('sensitive'));
    }
    for(const value of [{},{copyright:' '},{copyright:123}]){
        const src=googleSource(async url=>response(url.pathname.includes('create')?session():value));
        src.configure(key,'CN',false,false);await assert.rejects(src.view(cfg,signal()));
    }
    const s=googleSource(async url=>response(url.pathname.includes('create')?session():data));
    s.configure(key,'CN',false,false);const v=await s.view(cfg,signal());await assert.rejects(v.tile(15,25,signal()));
});
