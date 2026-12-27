// Optional Google Maps Map Tiles API. Images are displayed only; there is
// no pixel reading, model input, disk archive or persistent credential.
const api='https://tile.googleapis.com';
const invalid=()=>new Error('当前视野缺少署名或有效地图数据');
const failure=status=>status===401||status===403?'请检查密钥、网站限制和计费设置':
    status===429?'服务限流或配额不足':status===400?'请检查图源配置或缩放级别':'影像暂不可用';
export function googleSource(request=fetch){
    let secret='',config=null,token=null,version=0;
    function clear(){secret='';config=token=null;version++}
    function configure(input,region,roads,hidpi){
        const key=String(input??'').trim(),area=String(region??'').trim().toUpperCase();
        if(!/^[a-zA-Z0-9_-]{18,160}$/.test(key))throw Error('请填写有效的 Google Maps 浏览器密钥。');
        if(!/^[A-Z]{2}$/.test(area))throw Error('地区请使用两个英文字母。');
        clear();
        secret=key;
        config={mapType:'satellite',language:'zh-CN',region:area,
            ...(roads?{layerTypes:['layerRoadmap']}:{}),
            ...(hidpi?{scale:'scaleFactor2x',highDpi:true}:{})};
    }
    async function call(path,params,signal,body,asImage=false){
        if(!secret)throw Error('请在图层里配置 Google Maps');
        const link=new URL(path,api);
        link.search=new URLSearchParams({...params,key:secret});
        let response;
        try{
            response=await request(link,{signal:AbortSignal.any([signal,AbortSignal.timeout(7500)]),
                credentials:'omit',redirect:'error',referrerPolicy:'strict-origin-when-cross-origin',
                cache:asImage?'default':'no-store',
                ...(body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})});
        }catch{throw Error('无法连接 Google Maps')}
        if(!response.ok)throw Error(failure(response.status));
        try{
            if(!asImage)return await response.json();
            const blob=await response.blob();
            if(!/^image\/(png|jpeg|webp)$/i.test(blob.type)||!blob.size||blob.size>4*1024*1024)throw invalid();
            return blob;
        }catch{throw invalid()}
    }
    async function view(frame,signal){
        const v=version;
        if(!token||Date.now()+60000>=token.until){
            const meta=await call('/v1/createSession',{},signal,config);
            signal.throwIfAborted();
            const until=Number(meta?.expiry)*1000;
            if(v!==version||typeof meta?.session!=='string'||!meta.session||!Number.isFinite(until)||until<=Date.now())throw invalid();
            token={value:meta.session,until};
        }
        const session=token.value;
        const {zoom,north,south,west,east}=frame;
        if(!Number.isInteger(zoom)||zoom<0||zoom>22||![north,south,west,east].every(Number.isFinite)||
            north<=south||north>=90||south<=-90||Math.abs(west)>=180||Math.abs(east)>=180)throw invalid();
        const data=await call('/tile/v1/viewport',{session,zoom,north,south,west,east},signal);
        signal.throwIfAborted();
        const credit=data?.copyright;
        if(v!==version||typeof credit!=='string'||!credit.trim()||credit.length>4000)throw invalid();
        const rects=Array.isArray(data.maxZoomRects)?data.maxZoomRects:[];
        const valid=rects.filter(r=>Number.isInteger(r?.maxZoom)&&r.maxZoom>=0&&r.maxZoom<=30&&
            [r.north,r.south,r.west,r.east].every(Number.isFinite));
        const supports=(lat,lon)=>{
            const covering=valid.filter(r=>lat>=r.south&&lat<=r.north&&(r.west<=r.east?
                lon>=r.west&&lon<=r.east:lon>=r.west||lon<=r.east));
            return !covering.length||covering.some(r=>r.maxZoom>=zoom);
        };
        async function tile(x,y,abort){
            const size=2**zoom;
            if(v!==version||![x,y].every(n=>Number.isInteger(n)&&n>=0&&n<size))throw invalid();
            const image=await call('/v1/2dtiles/'+zoom+'/'+x+'/'+y,{session},abort,null,true);
            abort.throwIfAborted();
            if(v!==version)throw invalid();
            return image;
        }
        return {credit,tile,supports};
    }
    return {configure,clear,view,get active(){return !!secret}};
}

export function satelliteView(el,source,unproject){
    const tiles=el.querySelector('.tiles'),status=el.querySelector('.basemap-note');
    const credit=el.querySelector('.google-credit'),line=credit.querySelector('.google-providers');
    let active=false,job=null,timer,signature='',failure=false;
    const rendered=new Map();
    function message(value,retry=false){
        status.textContent=value;
        status.hidden=!value;status.disabled=!retry;
    }
    function remove(key){
        const img=rendered.get(key);
        if(!img)return;
        img.onload=img.onerror=null;
        URL.revokeObjectURL(img.src);img.remove();rendered.delete(key);
    }
    function empty(){
        for(const key of [...rendered.keys()])remove(key);
        credit.hidden=true;line.textContent='';
    }
    function stop(){
        if(!active)return;
        active=false;failure=false;
        clearTimeout(timer);job?.abort();job=null;
        signature='';empty();message('');
    }
    function update(frame){
        const {left,top,zoom,width,height}=frame;
        const id=[left,top,zoom,width,height].join('-');
        if(active&&signature===id)return;
        clearTimeout(timer);job?.abort();
        signature=id;active=true;
        const controller=new AbortController();job=controller;
        const {signal}=controller;
        const count=2**zoom;
        const clamp=n=>Math.min(179.9999999,Math.max(-179.9999999,n));
        const tl=unproject(left,top,zoom),br=unproject(left+width,top+height,zoom);
        const bounds={zoom,north:tl.lat,south:br.lat,west:clamp(tl.lon),east:clamp(br.lon)};
        if(width>=256*count){bounds.west=-179.9999999;bounds.east=179.9999999}
        const visible=new Map();
        for(let x=Math.floor(left/256);x<(left+width)/256;x++)
            for(let y=Math.max(0,Math.floor(top/256));y<Math.min(count,(top+height)/256);y++){
                const key=zoom+'-'+x+'-'+y;
                const transform='translate('+(x*256-left)+'px,'+(y*256-top)+'px)';
                visible.set(key,{x:(x%count+count)%count,y,transform,center:unproject(x*256+128,y*256+128,zoom)});
                if(rendered.has(key))rendered.get(key).style.transform=transform;
            }
        for(const key of [...rendered.keys()])if(!visible.has(key))remove(key);
        if(!rendered.size)credit.hidden=true;
        if(failure)return;
        message('正在核对卫星图覆盖范围…');
        function reject(reason){
            if(job!==controller||signal.aborted)return;
            failure=true;controller.abort();empty();
            message(reason+' · 点此重试',true);
        }
        // A drag or pinch may produce dozens of camera updates per second.
        // Wait for it to settle before metered requests. No off-screen tiles.
        timer=setTimeout(async()=>{
            try{
                const meta=await source.view(bounds,signal);
                if(signal.aborted)return;
                if(!visible.size||visible.size>80)throw invalid();
                if([...visible.values()].some(({center:p})=>!meta.supports(p.lat,p.lon))){
                    empty();message('该区域没有这一档清晰度，请缩小地图',false);return;
                }
                line.textContent=meta.credit;
                credit.hidden=false;
                message('正在加载 Google Maps 卫星影像…');
                const fresh=[...visible.entries()].filter(([k])=>!rendered.has(k));
                // Stop the batch immediately on a bad session or quota error.
                const worker=async()=>{
                    while(fresh.length&&!signal.aborted){
                        const [key,t]=fresh.shift();
                        const blob=await meta.tile(t.x,t.y,signal);
                        if(signal.aborted)return;
                        const img=new Image(256,256);
                        img.className='satellite-tile';img.alt='';img.draggable=false;
                        img.style.transform=t.transform;
                        img.onerror=()=>{if(rendered.get(key)===img)reject('影像无法解码')};
                        img.src=URL.createObjectURL(blob);
                        rendered.set(key,img);tiles.append(img);
                    }
                };
                await Promise.all(Array.from({length:Math.min(4,fresh.length)},worker));
                if(!signal.aborted)message('');
            }catch(e){
                // Never print provider response text, URLs, keys or tokens.
                const reason=String(e?.message||'');
                const safe=['请检查密钥、网站限制和计费设置','服务限流或配额不足','请检查图源配置或缩放级别',
                    '影像暂不可用','无法连接 Google Maps','当前视野缺少署名或有效地图数据'];
                reject(safe.includes(reason)?reason:'卫星图加载失败');
            }
        },230);
    }
    return {stop,update};
}
