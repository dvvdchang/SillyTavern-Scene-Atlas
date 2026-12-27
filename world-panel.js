import {kinds, speeds, newId, xyName} from './world.js';
import {packageText,readImport} from './world-store.js';

function el(tag,text,css) {
    const node=document.createElement(tag);
    if(text!=null)node.textContent=text;
    if(css)node.className=css;
    return node;
}
function btn(text,css,fn) {
    const node=el('button',text,css);
    node.type='button';node.onclick=fn;return node;
}
function input(css,value='',placeholder='',type='text') {
    const node=el('input',null,css);
    node.type=type;node.value=value??'';node.placeholder=placeholder;
    if(type==='number'){node.min='0.001';node.max='1000000';node.step='any';}
    return node;
}
function fields(text,node) {
    const label=el('label',text,'world-field');label.append(node);return label;
}
function select(css,options,value) {
    const node=el('select',null,css);
    for(const [id,label] of options)node.add(new Option(label,id));
    node.value=value;return node;
}
function guarded(text,css,action) {
    let confirm=false;
    const button=btn(text,css,()=>{
        if(confirm)action();
        else {confirm=true;button.textContent='再次点击确认删除';}
    });
    return button;
}
function download(world) {
    const url=URL.createObjectURL(new Blob([packageText(world)],{type:'application/json'}));
    const a=el('a');
    a.href=url;a.download=world.name.replace(/[\\/:*?"<>|]/g,'_')+'.atlas.json';
    document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1500);
}

export function worldPanel(root,library,actions) {
    const $=s=>root.querySelector(s);
    const layer=$('.world-shade'),box=$('.world-sheet'),file=$('.map-file');
    let seq=0, returnFocus;
    const get=actions.data;
    const error=el('p','','world-error');
    error.setAttribute('role','alert');
    function hide() {
        ++seq;
        if(layer.hidden)return;
        layer.hidden=true;box.replaceChildren();
        for(const e of root.querySelectorAll('dialog>header,dialog>main,dialog>.welcome'))e.inert=false;
        returnFocus?.focus?.();
    }
    function show(title,back) {
        ++seq;
        if(layer.hidden) {
            returnFocus=root.activeElement;
            for(const e of root.querySelectorAll('dialog>header,dialog>main,dialog>.welcome'))e.inert=true;
        }
        layer.hidden=false;box.replaceChildren();box.scrollTop=0;
        const head=el('div',null,'world-head');
        if (back)head.append(btn('‹ 返回','world-back',back));
        const h=el('h3',title);h.id='world-title';head.append(h);
        const close=btn('×','world-close',hide);close.setAttribute('aria-label','关闭地图管理');
        head.append(close);box.append(head,error);
        error.textContent='';close.focus();
    }
    async function work(job) {
        const ticket=seq, chat=get().chatKey;
        const current=()=>seq===ticket && chat===get().chatKey;
        const busy=box.querySelectorAll('button:not(:disabled)');
        busy.forEach(b=>b.disabled=true);
        error.textContent='';
        try {await job(current);}
        catch(e) {
            if(current()) {
                error.textContent=e?.message||'操作失败，请重试';
                error.scrollIntoView({block:'nearest'});
            }
        }finally{busy.forEach(b=>b.disabled=false);}
    }
    function bind(world,pick) {
        hide();actions.bind(world,pick);
    }
    function put(next,then) {
        return work(async current=>{
            const saved=await library.put(next);
            if(current())then(saved);
        });
    }
    function readMap(id,then) {
        return work(async current=>{
            const w=await library.get(id);
            if(!w) throw new Error('本机找不到这张地图，请重新导入地图包');
            if(current())then(w);
        });
    }
    function properties(world,fresh=false,duplicate=false) {
        show(fresh?'确认导入':'地图资料',catalog);
        const form=el('form',null,'world-form');
        const image=el('img',null,'world-thumb');image.src=world.image;image.alt='地图预览';
        const name=input('map-name',world.name);name.maxLength=32;name.required=true;
        const km=input('map-width',world.widthKm,'未知可留空','number');
        const ok=el('button',fresh?'导入并使用':'保存地图资料','primary save-map');
        form.append(image,el('small',world.width+' × '+world.height+' · '+world.places.length+' 个地点 · '+world.routes.length+' 条交通线'),
            fields('地图名称',name),fields('整张图从左到右的距离（公里）',km),
            el('small','地图上方为北。没有比例尺时仅显示相对图宽，不估算直线耗时。'));
        if(duplicate)form.append(el('small','图库已有同编号地图。本次会保存为副本，不覆盖原图。'));
        if(!fresh)form.append(el('small','同一张图的资料、地点与线路供使用它的聊天共用。探索进度独立。'));
        form.append(ok);
        form.onsubmit=e=>{
            e.preventDefault();
            put({...world,name:name.value,widthKm:km.value===''?null:Number(km.value)},saved=>bind(saved));
        };
        box.append(form);
    }
    function present(w,current) {
        return library.list().then(rows=>{
            if(!current())return;
            const duplicate=rows.some(row=>row.id===w.id);
            properties(duplicate?{...w,id:newId(),name:(w.name.slice(0,26)+' 副本')}:w,true,duplicate);
        });
    }
    file.onchange=()=>{
        const source=file.files[0];file.value='';
        if(!source || layer.hidden)return;
        void work(async current=>present(await readImport(source),current));
    };
    function catalog() {
        if(!get().available)return;
        actions.prepare();show('我的地图');
        const intro=el('p','图片、地点和线路保存在本浏览器，其他聊天也能选用。更换设备或清理网站数据前，请导出地图包。','map-explain');
        const controls=el('div',null,'world-actions');
        controls.append(btn('导入图片或地图包','primary import-map',()=>file.click()),
            btn('试用示例图','sample-map',()=>work(async current=>{
                const {exampleWorld}=await import('./world-example.js');
                if(current())await present(exampleWorld(),current);
            })));
        const list=el('div',null,'catalog');
        const online=btn('','map-entry online-entry',()=>bind(null));
        const identity=el('span');
        identity.append(el('strong','现实地图'),el('small','联网查询地点和环境'));
        online.append(identity,el('span',!get().local?'使用中':'切换 ›'));
        online.disabled=!get().local;
        list.append(online);
        box.append(controls,el('small','PNG、JPG、WebP（10 MB 内）或 .atlas.json（15 MB 内）'),intro,list);
        if(get().missing)box.append(el('small','本聊天缺少底图。导入原地图包可找回对应进度。'));
        const ticket=seq;
        library.list().then(rows=>{
            if(ticket!==seq)return;
            for(const row of rows) {
                const active=get().worldId===row.id;
                const item=el('section',null,'map-record');
                const choose=btn('','map-entry saved-world',()=>readMap(row.id,w=>bind(w)));
                const desc=el('span');
                desc.append(el('strong',row.name),el('small',row.count+' 处地点 · '+(row.widthKm?'图宽 '+row.widthKm+' 公里':'未标比例')));
                choose.append(desc,el('span',active?'当前地图':'使用 ›'));item.append(choose);
                const tools=el('div',null,'catalog-tools');
                if(active) {
                    tools.append(btn('地图资料','map-properties',()=>readMap(row.id,w=>properties(w))),
                        btn('地点','map-places',()=>readMap(row.id,w=>places(w))),
                        btn('交通线','map-roads',()=>readMap(row.id,w=>roads(w))));
                }
                tools.append(btn('导出','export-map',()=>readMap(row.id,w=>download(w))));
                if(!active)tools.append(guarded('删除','remove-map',()=>work(async current=>{
                    await library.remove(row.id,row.revision);if(current())catalog();
                })));
                item.append(tools);list.append(item);
            }
            if (rows.some(r=>r.id!==get().worldId))box.append(el('small','删除会移除此浏览器上的共享底图。对应聊天的足迹仍保留，需重新导入原包才能继续。'));
        }).catch(e=>{if(ticket===seq)error.textContent=e.message;});
    }
    function places(w) {
        show('编辑地点',catalog);
        box.append(el('small','这里列出全部标注，包含隐藏地点。新增时请先在图上点选位置。'));
        const list=el('div',null,'editor-list');
        for(const p of w.places) {
            const b=btn('','edit-place-row',()=>place(w,p,()=>places(w)));
            b.append(el('strong',p.name),el('small',(p.hidden?'隐藏 · ':'')+p.kind+' · '+xyName(p)));list.append(b);
        }
        box.append(list,btn('返回地图选点','primary',hide));
    }
    function place(w,p,back) {
        if(!w || !p)return;
        if(p.id) p=w.places.find(v=>v.id===p.id)||p;
        show(p.id?'编辑地点':'标注地点',back);
        const form=el('form',null,'world-form');
        const suggestion=get().awaiting && !['途中','未知'].includes(get().awaiting) ? get().awaiting : '';
        const name=input('place-name',p.id?p.name:p.suggestion||suggestion,'如潮生港');name.required=true;name.maxLength=30;
        const options=[...new Set([...kinds,p.kind].filter(Boolean))].map(k=>[k,k]);
        const kind=select('place-kind',options,p.kind||'城镇');
        const aliases=input('place-aliases',(p.aliases||[]).join('、'),'用顿号分开，如旧港、海门');
        const note=el('textarea',null,'place-note');note.rows=2;note.maxLength=100;
        note.placeholder='地貌、资源或通行提示，可选';note.value=p.note||'';
        const region=input('place-region',p.region,'如北境 / 雾川郡，可留空');region.maxLength=42;
        const elevation=input('place-elevation',p.elevationM,'未知就留空','number');
        elevation.min='-10000000';elevation.max='10000000';
        const geography=el('div',null,'world-actions');
        geography.append(fields('所属区域',region),fields('海拔（米）',elevation));
        const secret=input('place-hidden','','','checkbox');secret.checked=!!p.hidden;
        const toggle=el('label',null,'trip-check');toggle.append(secret,'接近后才发现');
        const controls=el('div',null,'world-actions');
        const save=el('button','保存地点','primary save-place');
        const here=el('button','保存并定位','locate-place');
        const pos=el('div',null,'world-actions'),x=input('place-x',+(p.x*100).toFixed(5),'','number'),y=input('place-y',+(p.y*100).toFixed(5),'','number');
        for(const value of [x,y]){value.max='100';value.min='0';value.required=true;}
        pos.append(fields('横向 %',x),fields('纵向 %',y));
        controls.append(save,here);
        form.append(fields('地点名',name),fields('类别',kind),fields('地点别名',aliases),geography,fields('当前位置说明',note),pos,toggle,el('small','坐标从左上角向右、向下计算。编辑会更新所有使用这张图的聊天。'),controls);
        form.onsubmit=e=>{
            e.preventDefault();
            const updated={id:p.id||newId('p'),name:name.value,kind:kind.value,x:Number(x.value)/100,y:Number(y.value)/100,
                region:region.value.trim(),elevationM:elevation.value===''?null:Number(elevation.value),
                aliases:aliases.value.split(/[、,，]/).map(s=>s.trim()).filter(Boolean),note:note.value.trim().replace(/\s+/gu,' '),hidden:secret.checked};
            const next=p.id?w.places.map(v=>v.id===p.id?updated:v):[...w.places,updated];
            put({...w,places:next},saved=>bind(saved,e.submitter===here?saved.places.find(v=>v.id===updated.id):null));
        };
        if (p.id)form.append(guarded('删除地点和关联线路','delete-place',()=>put({...w,places:w.places.filter(v=>v.id!==p.id),
            routes:w.routes.filter(r=>r.from!==p.id&&r.to!==p.id)},saved=>bind(saved))));
        box.append(form);name.focus();
    }
    function roads(w,edit=null) {
        if (!w)return;
        show('地图交通线',catalog);
        if (w.places.length<2) {
            box.append(el('p','先在地图上标注两个地点，就能在这里设定路程、交通方式和耗时。'),btn('返回地图','primary',hide));return;
        }
        const form=el('form',null,'world-form');
        const options=w.places.map(p=>[p.id,p.name+' · '+p.kind]);
        const from=select('road-from',options,edit?.from||get().point?.id||w.places[0].id);
        const to=select('road-to',options,edit?.to||w.places.find(p=>p.id!==from.value).id);
        const mode=select('road-mode',Object.keys(speeds).map(key=>[key,key]),edit?.mode||'步行');
        const km=input('road-km',edit?.km,'实际路程','number');km.required=true;
        const hours=input('road-hours',edit?.hours,'留空按时速估算','number');
        form.append(el('small','双向连接。按已发现的交通线选择总路程较短的走法。编辑器会显示全部地点。'),
            fields('起点',from),fields('终点',to),fields('出行方式',mode),fields('路程（公里）',km),fields('耗时（小时，可选）',hours),
            el('button',edit?'保存更改':'添加交通线','primary save-road'));
        const rest=w.routes.filter(r=>r!==edit);
        const refresh=saved=>{actions.update(saved);roads(saved);};
        form.onsubmit=e=>{
            e.preventDefault();
            put({...w,routes:[...rest,{from:from.value,to:to.value,km:Number(km.value),mode:mode.value,hours:hours.value?Number(hours.value):null}]},refresh);
        };
        if(edit)form.append(guarded('删除交通线','delete-road',()=>put({...w,routes:rest},refresh)));
        const list=el('div',null,'editor-list'), names=new Map(w.places.map(p=>[p.id,p.name]));
        for(const r of w.routes)list.append(btn(names.get(r.from)+' ↔ '+names.get(r.to)+' · '+r.mode+' '+r.km+' 公里','edit-road',()=>roads(w,r)));
        box.append(form,list);
    }
    layer.onclick=e=>{if(e.target===layer)hide();};
    return {catalog,hide,place:p=>place(get().world,p),roads:()=>roads(get().world),isOpen:()=>!layer.hidden};
}
