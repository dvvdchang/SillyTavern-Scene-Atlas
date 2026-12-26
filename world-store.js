import {mapId,newId,worldData} from './world.js';

const maxImage=10*1024*1024;
const maxFile=15*1024*1024;
const format='scene-atlas/world';
const namespace='scene-atlas.library.v1';
function check(condition,message) { if (!condition) throw new Error(message); }
function imageType(bytes) {
    const magic=String.fromCharCode(...bytes.slice(0,12));
    if (magic.startsWith('\x89PNG\r\n\x1a\n')) return 'image/png';
    if (magic.startsWith('\xff\xd8\xff')) return 'image/jpeg';
    if (magic.startsWith('RIFF') && magic.slice(8,12)==='WEBP') return 'image/webp';
    throw new Error('请选择 PNG、JPG 或 WebP 底图，或行迹导出的地图包');
}
function imageData(source) {
    check(typeof source==='string' && source.length<maxFile,'地图包缺少内嵌底图或文件太大');
    const head=source.match(/^data:(image\/(?:png|jpeg|webp));base64,/);
    check(head,'只接受内嵌 PNG、JPG、WebP，不会加载网络链接');
    let bytes;
    try {bytes=Uint8Array.from(atob(source.slice(head[0].length)),v=>v.charCodeAt(0));}
    catch {throw new Error('底图内容损坏，请重新导出');}
    check(bytes.length<=maxImage,'底图不能超过 10 MB');
    check(head[1]===imageType(bytes),'图片内容与类型不一致');
    return new Blob([bytes],{type:head[1]});
}
function readImage(file) {
    return new Promise((resolve,reject)=>{
        const reader=new FileReader();
        reader.onerror=()=>reject(new Error('无法读取文件'));
        reader.onload=()=>resolve(reader.result);
        reader.readAsDataURL(file);
    });
}
export function packageText(world) {
    return JSON.stringify({format,version:1,...worldData(world),image:world.image});
}
export function parsePackage(data) {
    check(typeof data==='string' && data.length<=maxFile,'地图包不能超过 15 MB');
    let value;
    try {value=JSON.parse(data.replace(/^\uFEFF/,''));}catch {throw new Error('地图包不是有效的 JSON');}
    check(value?.format===format && value?.version===1,'需要行迹地图包（scene-atlas/world，版本 1）');
    const fields=worldData(value);
    const blob=imageData(value.image);
    return {fields,blob,image:value.image};
}
export async function readImport(file) {
    check(file?.size>0 && file.size<=maxFile,'请选择 15 MB 内的地图包或 10 MB 内的底图');
    let fields,blob,image;
    if (/\.json$/i.test(file.name) || file.type==='application/json') {
        ({fields,blob,image}=parsePackage(await file.text()));
    } else {
        check(file.size<=maxImage,'底图不能超过 10 MB');
        const type=imageType(new Uint8Array(await file.slice(0,12).arrayBuffer()));
        blob=file.slice(0,file.size,type);
    }
    let bitmap;
    try {bitmap=await createImageBitmap(blob);}
    catch {throw new Error('浏览器无法解码这张底图，请检查文件');}
    const {width,height}=bitmap;
    bitmap.close();
    if (fields) check(width===fields.width && height===fields.height,'地图尺寸与内嵌图片不符');
    const base=fields||{id:newId(),name:file.name.replace(/\.[^.]+$/,'').replace(/[<>{}$\u0000-\u001f]/gu,'').trim().slice(0,32)||'我的地图',
        width,height,places:[],routes:[]};
    return {...worldData(base),image:image||await readImage(blob)};
}

// Images are per-browser IndexedDB objects. The account stores only the
// namespace. The chat contains the selected id and its own progress.
export function createLibrary(context) {
    let opening;
    function database() {
        if (!opening) opening=new Promise((resolve,reject)=>{
            const storage=context().accountStorage;
            let scope=storage?.getItem(namespace);
            if (storage && !scope) {scope=newId('library');storage.setItem(namespace,scope);}
            const request=indexedDB.open('scene-atlas-'+(scope||'preview'),1);
            request.onupgradeneeded=()=>{
                request.result.createObjectStore('maps',{keyPath:'id'});
                request.result.createObjectStore('catalog',{keyPath:'id'});
            };
            request.onerror=()=>reject(new Error('无法打开本地图库，请允许本网站存储数据'));
            request.onsuccess=()=>{
                const db=request.result;
                db.onversionchange=()=>{db.close();opening=null;};
                resolve(db);
            };
        }).catch(e=>{opening=null;throw e;});
        return opening;
    }
    async function run(write,fn) {
        const db=await database();
        return new Promise((resolve,reject)=>{
            const tx=db.transaction(['maps','catalog'],write?'readwrite':'readonly');
            let result,reason;
            tx.oncomplete=()=>resolve(result);
            tx.onabort=()=>reject(reason||new Error(tx.error?.name==='QuotaExceededError'?'浏览器空间不足，请先备份并清理不用的地图':'本地地图读写失败，原图未改变'));
            const fail=e=>{reason=e;tx.abort();};
            try {fn(tx.objectStore('maps'),tx.objectStore('catalog'),value=>{result=value;},fail);}
            catch(e){fail(e);}
        });
    }
    function read(store,key) {
        return run(false,(maps,catalog,done)=>{
            const req=store==='catalog'?catalog.getAll():maps.get(key);
            req.onsuccess=()=>done(req.result);
        });
    }
    function save(id,expected,world) {
        check(mapId(id),'地图编号无效');
        return run(true,(maps,catalog,done,fail)=>{
            const req=catalog.get(id);
            req.onsuccess=()=>{
                try{
                    if ((req.result?.revision??0)!==expected) throw new Error('地图已在另一窗口修改，请重新打开图库再操作');
                    if (!world) {maps.delete(id);catalog.delete(id);return;}
                    const saved={...world,revision:expected+1};
                    maps.put(saved);
                    catalog.put({id,name:saved.name,widthKm:saved.widthKm,count:saved.places.length,revision:saved.revision,updated:Date.now()});
                    done(saved);
                }catch(e){fail(e);}
            };
        });
    }
    return {
        async list() {return (await read('catalog')).sort((a,b)=>b.updated-a.updated);},
        async get(id) {
            if (!mapId(id)) return;
            const saved=await read('maps',id);
            if (!saved) return;
            check(/^data:image\/(?:png|jpeg|webp);base64,/.test(saved.image),'本地底图已损坏，请重新导入');
            return {...worldData(saved),image:saved.image,revision:saved.revision};
        },
        async put(world) {
            const data=worldData(world);
            check(/^data:image\/(?:png|jpeg|webp);base64,/.test(world.image) && world.image.length<=maxFile,'请导入有效的底图');
            return save(data.id,world.revision??0,{...data,image:world.image});
        },
        remove:(id,revision)=>save(id,revision,null),
        close() {opening?.then(db=>db.close()).catch(()=>{});opening=null;},
    };
}
