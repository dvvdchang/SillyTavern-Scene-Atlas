import { session, radii } from './session.js';
import { caps } from './survey.js';
import { findPin } from './pins.js';
import { panelHtml, pinPanel } from './pin-panel.js';
import { reportTypes } from './updates.js';
import { createProvider } from './provider.js';
import { mapView } from './map.js';
import { layerMenu } from './map-menu.js';
import {coordinateKey, meters, pointName, label, relationText} from './geo.js';
import {createRelief} from './relief.js';
import { kindName } from './places.js';
import { createEnvironment } from './environment.js';
import { createLibrary } from './world-store.js';
import { ranges, xyName } from './world.js';
import { samePoint } from './journey.js';
import { worldPanel } from './world-panel.js';
import { paintJourney } from './journey-panel.js';

const paths = {
    layers: '<path d="M12 3 2 8l10 5 10-5zM2 12l10 5 10-5M2 16l10 5 10-5"/>',
    bookmark: '<path d="M6 4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v17l-6-4-6 4z"/>',
    compass: '<circle cx="12" cy="12" r="9"/><path d="M15.7 8.3l-2.1 5.3-5.3 2.1 2.1-5.3z" fill="currentColor"/>',
    x: '<path d="M6 6l12 12M18 6 6 18"/>',
    search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/>',
    tune: '<path d="M3 7h5m4 0h9M3 17h10m4 0h4"/><circle cx="10" cy="7" r="2.2"/><circle cx="15" cy="17" r="2.2"/>',
    plus: '<path d="M5 12h14m-7-7v14"/>', minus: '<path d="M5 12h14"/>',
    center: '<circle cx="12" cy="12" r="7.5"/><circle cx="12" cy="12" r="2.5"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2"/>',
    pin: '<path d="M19 10c0 5-7 11-7 11S5 15 5 10a7 7 0 0 1 14 0Z"/><circle cx="12" cy="10" r="2.5"/>',
    refresh: '<path d="M4 12a8 8 0 1 0 3-6L4 9m0-6v6h6"/>',
};
const svg = name => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + paths[name] + '</svg>';
const icon = (key, name, title) => '<button type="button" class="icon ' + key + '" aria-label="' + title + '" title="' + title + '">' + svg(name) + '</button>';
function node(tag, text, css) {
    const el = document.createElement(tag);
    el.textContent = text;
    if (css) el.className = css;
    return el;
}

function panel() {
    return '<dialog aria-label="行迹 · 剧情地图">' +
    '<header><b class="brand">' + svg('compass') + '行迹</b><span class="chat"></span>' +
    '<button type="button" class="atlas-open" aria-label="选择或导入地图" title="选择或导入地图"><span>现实地图</span>⌄</button>' +
    '<label class="switch"><input type="checkbox" data-setting="enabled"><i></i>本聊天启用</label>' +
    icon('tune', 'tune', '地图设置') + icon('close', 'x','关闭地图') + '</header>' +
    '<section class="welcome"><div class="compass">' + svg('compass') + '</div><h2>把故事放在地图上</h2>' +
    '<p class="intro">在这段聊天里跟随角色的位置，把附近地点、方向和直线距离作为背景提供给模型。</p>' +
    '<label class="switch auto-start"><input type="checkbox" data-setting="auto"><i></i>自动识别剧情位置</label>' +
    '<div class="welcome-actions"><button class="start primary">开启本聊天的地图</button><button class="welcome-import">自定义地图</button></div>' +
    '<small class="privacy">Photon 接收地名和剧情坐标。OpenFreeMap 和 OpenStreetMap 提供地图与环境数据。开启自动识别后读取本聊天变量和最近消息，不读取设备定位。</small></section>' +
    '<main hidden><section class="map" aria-label="可拖动地图，点选后确认位置">' +
    '<div class="tiles"></div><div class="vector"></div><canvas class="online-track" hidden></canvas>' +
    '<div class="paper" hidden><img draggable="false" alt="自定义底图"><canvas></canvas><div class="sites"></div></div><div class="marks"></div>' +
    '<form class="search"><input type="search" placeholder="搜索地名或输入纬度, 经度" aria-label="搜索地点" maxlength="48" autocomplete="off">' +
    '<button title="搜索" aria-label="搜索">' + svg('search') + '</button></form>' +
    '<div class="results" hidden></div>' +
    '<div class="controls">' + icon('plus','plus','放大') + icon('minus','minus','缩小') + icon('center','center','回到当前位置') + '</div>' +
    '<button type="button" class="world-fit" hidden>全图</button><button class="layer-toggle" type="button" aria-label="地图图层" aria-expanded="false">'+svg('layers')+'<span class="map-mode">标准</span></button>' +
    '<button class="basemap-note" hidden role="status"></button>' +
    '<button class="tile-error" hidden>底图未加载 · 重试</button>' +
    '<div class="pin-report" hidden><span></span><button type="button">取消</button></div>'+
    '<div class="confirm" hidden><div><strong></strong><small></small></div><button class="pin-place" type="button">标注</button><button class="mark-world" hidden>编辑原图</button><button class="plan" hidden>规划</button><button class="primary choose">设为当前位置</button>' +
    icon('cancel','x','取消选点') + '</div>' +
    '<div class="google-credit" hidden><b aria-label="Google Maps">Google Maps</b><span class="google-providers"></span></div>'+
    '<span class="scale"></span><div class="credit"><span class="point-credit" hidden>行迹标注与地点</span><span class="custom-credit" hidden></span>' +
    '<span class="vector-credit"><a href="https://openfreemap.org/" rel="noopener noreferrer" target="_blank">OpenFreeMap</a> · <a href="https://openmaptiles.org/" rel="noopener noreferrer" target="_blank">© OpenMapTiles</a> · </span>' +
    '<a class="osm-credit" href="https://www.openstreetmap.org/copyright" rel="noopener noreferrer" target="_blank">© OpenStreetMap</a></div></section>' +
    '<aside><section class="current"><div class="row"><span class="descriptor">' + svg('pin') + '<span class="source">当前位置</span></span>' +
    '<label class="switch"><input type="checkbox" data-setting="locked"><i></i>锁定</label></div>' +
    '<div class="row"><h2 class="name"></h2>'+icon('bookmarks','bookmark','本聊天标注与别名')+'</div><p class="address"></p>' +
    '<div class="notice" role="status" hidden></div><button class="keep" hidden>仍在原地</button> <button class="restore" hidden>查看候选</button></section>' +
    '<div class="row tabs"><button class="places active">附近<span></span></button><button class="journey">行旅</button><button class="environment">环境</button><button class="preview">模型背景</button>' +
    icon('refresh','refresh','刷新周边') + '</div><section class="list"></section>' +
    '<section class="summary" hidden><div class="row preview-options"><small></small><button class="change-prefs">调整筛选</button></div><div class="plan-note" hidden></div><pre></pre><details class="format-hint" hidden><summary></summary><code></code></details></section><section class="land-info" hidden></section><section class="journey-info" hidden></section>' +
    '<footer><select class="range" aria-label="附近范围" data-setting="radius"></select><select class="world-range" aria-label="图上范围" data-setting="range" hidden></select><button class="scan">' + svg('compass') + '识别剧情</button></footer></aside></main>' +
    '<div class="world-shade" hidden><input class="map-file" type="file" accept=".png,.jpg,.jpeg,.webp,.json" hidden><section class="world-sheet" role="dialog" aria-modal="true" aria-labelledby="world-title"></section></div>' +
    '<section class="prefs layer-sheet" hidden><div class="row"><h3>地图图层</h3>'+icon('layer-close','x','关闭图层')+'</div>' +
    '<div class="base-choices"></div><div class="show-choices"></div><small class="show-hint"></small>' +
    '<form class="google-form" hidden><strong>Google Maps 卫星图</strong>'+
    '<small>可选，需开通计费的 Map Tiles API，按图块可能收费。只显示影像，地点和模型背景仍使用行迹的数据。</small>'+
    '<label class="key-label">浏览器密钥<input class="google-key" type="password" autocomplete="off" maxlength="160" spellcheck="false" placeholder="只在本页临时使用" required></label>'+
    '<label>使用地区<input class="google-region" aria-label="使用地区" maxlength="2" inputmode="text" required></label>'+
    '<label class="switch"><input type="checkbox" class="google-hidpi" checked><i></i>高分辨率图块</label>'+
    '<label class="switch"><input type="checkbox" class="google-roads"><i></i>叠加 Google 道路与地名</label>'+
    '<small>会向 Google 发送视野范围和网站来源。请限制密钥可用网站和接口。切卡、更换底图、停用或刷新后清除。'+
    '<a target="_blank" rel="noopener noreferrer" href="https://developers.google.com/maps/documentation/tile/usage-and-billing">查看计费说明</a></small>'+
    '<small class="google-error" role="alert"></small><div class="row"><button type="button" class="google-cancel">取消</button><button class="primary" type="submit">启用 Google 影像</button></div></form>'+
    '<div class="sources-row"><button class="edit-sat">配置卫星图</button><button class="edit-terrain">配置地形图</button><button class="source-clear">清除图源</button></div>' +
    '<form class="source-form" hidden><strong class="source-title"></strong><small>填入有权使用的 HTTPS XYZ 图片模板和署名。只在本页保留。浏览区域会发送给该服务。</small>' +
    '<input aria-label="图源地址" class="source-url" type="password" autocomplete="off" maxlength="1800" placeholder="https://…/{z}/{x}/{y}.png" required>' +
    '<input aria-label="图源署名" class="source-credit" placeholder="地图提供方署名" maxlength="100" required><small class="source-error" role="alert"></small>' +
    '<div class="row"><button type="button" class="source-cancel">取消</button><button class="primary">应用图源</button></div></form></section>' +
    panelHtml+
    '<section class="prefs alias-sheet" hidden><div class="row"><h3>标注与别名</h3>'+icon('alias-close','x','关闭标注与别名')+'</div>' +
    '<div class="pin-header row"><strong class="pin-counter"></strong><button class="pin-current" type="button">标注此处</button></div>'+
    '<div class="label-list"></div><strong>地点别名</strong>'+
    '<small class="alias-for"></small><form class="alias-form"><input aria-label="地点别名" placeholder="家、公司、学校…" maxlength="18" required><button class="primary">保存</button></form><small class="alias-error" role="alert"></small>' +
    '<div class="alias-list"></div><small>别名和位置随聊天保存。提取别名时直接使用已记住的坐标。</small></section>' +
    '<form class="prefs report-sheet" hidden><div class="row"><h3>补记本轮见闻</h3>'+icon('report-close','x','取消补记')+'</div>'+
    '<small>只影响这条回复所在的分支，不会更改原文、移动角色或添加坐标。</small>'+
    '<input class="report-name" aria-label="补记地点" placeholder="正文里的地名或已知地点" maxlength="30" required>'+
    '<label>地理变化<select class="report-status"></select></label>'+
    '<label>消息来源<select class="report-source"><option>亲见</option><option>传闻</option></select></label>'+
    '<small class="report-error" role="alert"></small><button type="submit" class="primary save-report">保存见闻</button></form>'+
    '<section class="prefs settings" hidden><div class="row prefs-head"><h3>本聊天设置</h3><button class="primary done">完成</button></div><label class="switch"><input type="checkbox" data-setting="auto"><i></i>自动识别剧情位置</label>' +
    '<small>直接从正文、位置栏和已有变量识别地点，无需额外模型。遇到同名或远距离跳转时，请手动确认。</small>' +
    '<label class="switch"><input type="checkbox" data-setting="marker"><i></i>主模型标记最终位置</label>' +
    '<small class="marker-help"></small>' +
    '<label class="switch"><input type="checkbox" data-setting="updates"><i></i>同步剧情地理变化</label>'+
    '<small>同时启用位置记录。在「环境」核对亲见和传闻，可忽略、补记或手动落图。默认随剧情更新。</small>'+
    '<div class="analysis-options" hidden><label>地理补解析<select class="analysis-mode" aria-label="地理补解析"><option value="off">关闭</option><option value="manual">仅手动</option><option value="missing">漏报或无效时补一次</option><option value="separate">每轮独立解析</option></select></label>'+
    '<label class="analysis-connection">解析连接<select class="analysis-source" aria-label="解析连接"></select></label>'+
    '<small class="analysis-help"></small></div>'+
    '<label class="switch adapt-control"><input type="checkbox" data-setting="adapt"><i></i>按本轮需求找地点</label>'+
    '<div class="planner-options"><label>扩查上限<select data-setting="maxRange" aria-label="扩查上限"></select></label>'+
    '<small class="planner-range"></small>'+
    '<label>发送前筛选<select class="planner-source" aria-label="发送前筛选"></select></label>'+
    '<small class="planner-help"></small></div>'+
    '<label class="switch"><input type="checkbox" data-setting="sendEnvironment"><i></i>把地理环境发给模型</label>' +
    '<small class="send-geo-help">下列选项控制模型收到的资料。地图图层只影响你看到的底图。</small>' +
    '<div class="geo-options"><div class="geo-filters">' +
    '<label><input type="checkbox" data-setting="infoWater">河湖与水岸</label>' +
    '<label><input type="checkbox" data-setting="infoRoads">道路与桥梁</label>' +
    '<label><input type="checkbox" data-setting="infoLand">用地与地表</label>' +
    '<label><input type="checkbox" data-setting="infoTerrain">山峰与高程</label></div>' +
    '<label class="switch"><input type="checkbox" data-setting="elevation"><i></i>读取地表高程</label>' +
    '<small>仅本页当前聊天。开启后向 AWS 请求附近的 Mapzen 高程图块。图块用于估计地面高低，不提供楼层或可通行路线。</small></div>' +
    '<div class="poi-options"><strong>提供给模型的附近地点</strong><div class="geo-filters">'+
    '<label><input type="checkbox" data-setting="sendNature">自然地标</label>'+
    '<label><input type="checkbox" data-setting="sendTransport">交通设施</label>'+
    '<label><input type="checkbox" data-setting="sendCulture">人文与生活</label></div></div>'+
    '<label>附近地点上限<select data-setting="count"></select></label>' +
    '<label>背景字数上限<select data-setting="budget"></select></label>' +
    '<small>设置和最近的定位记录随聊天保存。附近数据为地图服务返回的样本，距离不代表实际路线。</small>' +
    '<button class="clear">清空本聊天定位记录</button></section></dialog>';
}

let destroy;
export function deactivate() {
    destroy?.();
    destroy = null;
}
export function activate() {
    if (destroy) return;
    const get = () => globalThis.SillyTavern.getContext();
    const ctx = get();
    if (!ctx?.eventSource?.on || !ctx.eventSource.removeListener || !ctx.setExtensionPrompt || !ctx.saveMetadataDebounced ||
        !(ctx.eventTypes || ctx.event_types)?.CHAT_CHANGED) {
        console.warn('[行迹] 当前酒馆缺少聊天事件、背景或存档接口，未启用。');
        return;
    }
    const shell = document.createElement('div');
    shell.id = 'scene-atlas-root';
    const root = shell.attachShadow({mode:'open'});
    root.innerHTML = panel();
    const sheet = document.createElement('link');
    sheet.rel = 'stylesheet';
    sheet.href = new URL('./style.css', import.meta.url).href;
    root.prepend(sheet);
    document.body.append(shell);
    const $ = query => root.querySelector(query);
    const dialog = $('dialog'), prefs = $('.settings'), form = $('.search'), input = $('input[type=search]');
    const setting = key => $('[data-setting="' + key + '"]');
    for (const n of radii) setting('radius').add(new Option('周围 ' + meters(n), n));
    for (const n of caps) setting('maxRange').add(new Option(n?meters(n):'仅附近',n));
    for (const n of ranges) setting('range').add(new Option(n===1?'全图范围':'图宽 '+Math.round(n*100)+'% 内',n));
    for (let n = 1; n <= 12; n++) setting('count').add(new Option(n + ' 个', n));
    for (const n of [120, 150, 200, 240, 300, 400, 500]) setting('budget').add(new Option(n + ' 字', n));

    const editor=$('.report-sheet');
    for(const value of reportTypes)$('.report-status').add(new Option(value,value));
    let reportAt=null;
    function closeReport(){reportAt=null;editor.hidden=true;}
    $('.report-close').onclick=closeReport;
    editor.onsubmit=e=>{
        e.preventDefault();
        const problem=app.addReport(reportAt,$('.report-name').value,$('.report-status').value,$('.report-source').value);
        $('.report-error').textContent=problem;
        if(!problem){closeReport();$('.land-info').scrollTop=0;}
    };
    let draft = null, marking=null, model, app, currentTab = 'places', confirming = false, saveTimer;
    const buttons = [];
    const layout = () => map.update(model, draft, dialog.open);
    const layers = layerMenu(root,ctx,reset=>map.changeStyle(reset));
    const library=createLibrary(get);
    function closeSheets() {stopMarking();closeReport();personal.close();prefs.hidden=true;layers.hide();$('.alias-sheet').hidden=true;}
    const personal=pinPanel(root,{
        app:()=>app,closeSheets,
        show:p=>{draft=p;closeSheets();app.dismiss();$('main').scrollTop=0;},
        done:()=>{draft=null;input.value='';paint(model);},
    });
    const worlds=worldPanel(root,library,{
        data:()=>model,prepare:closeSheets,
        update:world=>{draft=null;app.useWorld(world);},
        bind:(world,point)=>{
            draft=null;closeSheets();input.value='';currentTab='places';
            app.useWorld(world);
            if(point)void app.setPoint(point);
            $('main').scrollTop=0;
        },
    });
    const chooseMap=()=>{if(worlds.isOpen())worlds.hide();else worlds.catalog();};
    $('.atlas-open').onclick=chooseMap;
    $('.welcome-import').onclick=chooseMap;
    const map = mapView($('.map'), (p,group) => {
        if(personal.open())return;
        if(marking) {
            if(p.id||group){$('.pin-report span').textContent='此处已有标注，请点空白处添加「'+marking.name+'」。';return;}
            const suggestion=marking.name;
            stopMarking();
            worlds.place({...p,suggestion});
            return;
        }
        draft = group?null:p;
        if(group)app.showSites(group);
        else app.dismiss();
        if (matchMedia('(max-width: 720px)').matches) $('main').scrollTop = 0;
    },layers.options,layers.display);
    function stopMarking(){
        marking=null;
        $('.pin-report').hidden=true;
    }
    $('.pin-report button').onclick=stopMarking;
    function reset() {
        closeReport();stopMarking();personal.close();
        worlds.hide();
        draft = null;
        confirming = false;
        input.value = '';
        prefs.hidden = true;
        layers.hide();
        $('.alias-sheet').hidden=true;
        $('.alias-form input').value='';
        $('.alias-error').textContent='';
        $('.clear').textContent = '清空本聊天定位记录';
    }
    function open() {
        if (!dialog.open) dialog.showModal();
        paint(model);
    }
    function mount() {
        for (const [key, parent] of [['menu', '#extensionsMenu'], ['settings','#extensions_settings2']]) {
            const target = document.querySelector(parent);
            if (!target || document.getElementById('scene-atlas-' + key)) continue;
            const btn = node('button','',key === 'menu' ? 'list-group-item flex-container flexGap5 interactable' : 'menu_button menu_button_icon');
            btn.type = 'button';
            btn.id = 'scene-atlas-' + key;
            btn.style.width = 'fit-content';
            btn.append(node('i','','fa-solid fa-map-location-dot extensionsMenuExtensionButton'),node('span','行迹 · 剧情地图'));
            btn.onclick = open;
            target.append(btn);
            buttons.push(btn);
        }
    }
    function tab(key) {
        currentTab=key;
        for(const [name,section] of [['places','.list'],['preview','.summary'],['environment','.land-info'],['journey','.journey-info']]){
            $(section).hidden=key!==name;
            $('.'+name).classList.toggle('active',key===name);
        }
    }
    function renderRelief(data,body) {
        const profile=data.relief;
        if(!data.elevation) {
            const enable=node('button','读取地表高程','elevation-enable');
            enable.type='button';enable.disabled=data.searching;
            enable.onclick=()=>app.set('elevation',true);
            body.append(enable,node('small','会向 AWS 请求附近的高程图块。仅此聊天、本页有效，随时可在设置中关闭。'));
            return;
        }
        if(!profile || profile.failed) {
            body.append(node('small',data.searching?'正在读取高程…':'暂无可靠高程，可稍后刷新周边。'));return;
        }
        body.append(node('strong','地势 · 地表海拔约 '+profile.center+' 米'));
        const grid=node('div','','elevation-grid');
        const labels=['北','东北','东','东南','南','西南','西','西北'];
        for(const i of [7,0,1,6,-1,2,5,4,3]){
            const m=i<0?profile.center:profile.heights?.[i], diff=m-profile.center;
            const cell=node('div','',i<0?'datum':!Number.isFinite(m)?'':diff>=25?'higher':diff<=-25?'lower':'');
            cell.append(node('span',i<0?'当前位置':labels[i]),node('b',Number.isFinite(m)?m+' 米':'未知'));
            grid.append(cell);
        }
        body.append(grid,node('small','周围八格是距此约 '+meters(profile.radius)+' 的采样海拔。估计高差不代表沿途坡度或视线。'));
        if(profile.partial)body.append(node('small',profile.stale?'显示上次采样值。':'部分方向没有数据。'));
        const source=node('a','Mapzen 地形数据与来源署名','terrain-source');
        source.href='https://github.com/tilezen/joerd/blob/master/docs/attribution.md';
        source.target='_blank';source.rel='noopener noreferrer';
        body.append(source);
    }
    function renderReports(data,body) {
        const reports=data.reports;
        const count=reports.filter(r=>!r.ignored).length;
        const trigger=$('.environment');
        trigger.textContent=count?'环境 '+count:'环境';
        trigger.classList.toggle('has-news',!!data.issue);
        if(!data.updates||!data.enabled)return;
        const section=node('section','','reports');
        const top=node('div','','row');
        top.append(node('strong','剧情见闻'),node('small',data.sendEnvironment?'与地图分开记录':'仅本地查看'));
        if(data.reportTarget) {
            const edit=node('button','补记','add-report');
            edit.onclick=()=>{
                closeSheets();
                reportAt=data.reportTarget;
                editor.reset();$('.report-error').textContent='';
                editor.hidden=false;$('.report-name').focus();
            };
            top.append(edit);
        }
        section.append(top);
        const parse=data.analysis;
        if(parse.mode!=='off'){
            const tools=node('div','','analysis-tools');
            const action=node('button',parse.busy?'取消解析':parse.done?'已解析':'补解析本轮','analyze-now');
            action.disabled=!parse.busy&&(!data.reportTarget||parse.done||data.locked||!data.auto);
            action.onclick=()=>parse.busy?app.cancelRecovery():void app.recover();
            const model=parse.available.find(v=>v.id===parse.source)?.label||'连接不可用';
            tools.append(node('small',model),action);section.append(tools);
            if(parse.note)section.append(node('div',parse.note,'analysis-note'));
        }
        if(data.issue&&!parse.busy&&!parse.done)section.append(node('div',data.issue,'report-issue'));
        if(data.signals.size)section.append(node('small','图上  !  受阻或危险　?  待核　✓  通行或解除','report-key'));
        if(!reports.length&&!data.issue)section.append(node('p','本聊天暂无地理变化。'));
        for(const item of reports){
            const row=node('div','','report'+(item.ignored?' ignored':''));
            const heading=node('div','','report-title');
            const source=node('span',item.source,item.source==='传闻'?'heard':'seen');
            heading.append(source,node('b',item.name),node('span',item.pending?'通行待核':item.status,'condition'));
            const meta=node('div','','report-meta');
            const text='#'+item.i+(item.manual?' · 补记':item.supplement?' · 补解析':'')+(item.ambiguous?' · 同名待核':!item.mapped?' · 未定位':'')+(item.ignored?' · 已忽略':'');
            meta.append(node('small',text));
            if(!item.ignored&&!item.mapped&&!item.ambiguous&&data.world){
                const pin=node('button','在图上标注','pin-new');
                pin.onclick=()=>{
                    draft=null;marking=item;app.dismiss();
                    $('.pin-report span').textContent='请点地图空白处，标注「'+item.name+'」';
                    $('.pin-report').hidden=false;$('main').scrollTop=0;
                };
                meta.append(pin);
            }
            if(item.review&&item.mapped&&!item.ignored&&!item.ambiguous){
                const review=node('button',item.pending?'确认中断':'撤销确认','review-damage');
                review.onclick=()=>app.reviewReport(item);
                meta.append(review);
            }
            const toggle=node('button',item.ignored?'恢复':'忽略','toggle-report');
            toggle.setAttribute('aria-label',toggle.textContent+'「'+item.name+'」的这条见闻');
            toggle.onclick=()=>app.toggleReport(item);
            meta.append(toggle);
            row.append(heading);
            if(item.quote)row.append(node('q',item.quote));
            row.append(meta);section.append(row);
        }
        body.append(section);
    }
    function renderAnalysis(data) {
        const {mode,source,available}=data.analysis;
        const group=$('.analysis-options'),select=$('.analysis-mode'),connection=$('.analysis-source');
        group.hidden=!data.updates;
        if(group.hidden)return;
        const same=Array.from(connection.options).length===available.length&&available.every((v,i)=>
            connection.options[i].value===v.id&&connection.options[i].textContent===v.label);
        if(!same)connection.replaceChildren(...available.map(o=>new Option(o.label,o.id)));
        select.value=mode;
        if(source)connection.value=source;
        select.disabled=!available.length||data.locked||!data.auto||!data.markerAvailable;
        connection.disabled=select.disabled;
        $('.analysis-connection').hidden=!available.length;
        const fee='每次解析额外发送本轮正文（最多末尾 10000 字）、玩家名和相关地名，可能计费。刷新、切卡或换图后关闭。';
        const help=mode==='separate'?'主模型不再附加行迹指令，正常回复后单独解析一次。':
            mode==='missing'?'同轮标记缺失或校验不通过时补一次。':mode==='manual'?'点「环境 → 补解析本轮」时才请求。':'默认不发额外请求。';
        $('.analysis-help').textContent=!available.length?'可使用当前直连 DeepSeek 的 Flash，或在酒馆连接管理器保存一个聊天补全配置。':
            help+fee;
    }
    function renderPlanner(data) {
        const {source,available,goals,busy,note,extendedTo}=data.planning;
        const select=$('.planner-source');
        const options=[{id:'',label:'仅本地 · 不调用模型'},...available];
        if(select.options.length!==options.length||options.some((o,i)=>select.options[i].value!==o.id||select.options[i].textContent!==o.label))
            select.replaceChildren(...options.map(o=>new Option(o.label,o.id)));
        select.value=options.some(o=>o.id===source)?source:'';
        select.disabled=!available.length;
        $('.planner-options').hidden=!data.adapt;
        const unscaled=data.local&&!data.world?.widthKm;
        setting('maxRange').disabled=!!(unscaled||data.local&&data.range===1);
        $('.planner-range').textContent=unscaled?'这张图没有现实比例，仅按图宽筛选已知地点。':
            data.local?'就近优先，缺少匹配时再查更远的已知标注。不联网查图。':
            '只在附近缺少匹配地点时向 Photon 补查一次。按需求扩至 1、3、10 或 30 公里，不改变常用范围。';
        $('.planner-help').textContent=!available.length?'仅本地筛选。可选用直连 DeepSeek 或酒馆的聊天补全连接。':
            '选模型后，遇到复杂需求会额外发送本轮输入和候选地名、类别，可能计费。只在本页本聊天有效。';
        const detail=data.adapt?[busy?'正在查找…':note,goals.length?'本轮关注'+goals.join('、'):'',
            extendedTo&&!note.includes(meters(extendedTo))&&!note.startsWith('沿用上轮')?'补充范围至'+meters(extendedTo):''].filter(Boolean):[];
        const label=$('.plan-note');
        label.textContent=detail.join(' · ');
        label.hidden=!detail.length;
    }
    function renderEnvironment(data) {
        const body=$('.land-info');
        body.replaceChildren();
        if(data.conflict)body.append(node('div',data.conflict,'report-issue'));
        renderReports(data,body);
        if(data.world) {
            body.append(node('strong',data.world.name));
            if(data.point&&!data.awaiting) {
                const p=data.point;
                if(p.region)body.append(node('small','区域 · '+p.region));
                if(Number.isFinite(p.elevationM))body.append(node('small','地图标注海拔 '+p.elevationM+' 米'));
                body.append(node('p',p.note?(data.reports.length?'底图原注 · ':'')+p.note:'当前位置暂无说明。'));
                if(p.id) {
                    const lines=data.world.routes.filter(r=>r.from===p.id||r.to===p.id);
                    for(const route of lines) {
                        const other=data.visible.find(v=>v.id===(route.from===p.id?route.to:route.from));
                        if(other)body.append(node('div',route.mode+'至'+other.name+' · '+route.km+' 公里','feature'));
                    }
                }
            } else body.append(node('p','确认当前位置后，可查看地点说明和已知交通线。'));
            body.append(node('small',data.world.widthKm?'按图宽 '+data.world.widthKm+' 公里估算距离。':'当前地图没有比例尺，方向按上北下南计算。'));
            body.append(node('small','内容来自当前地图包。编辑地点时可补充地貌与通行提示。'));
            return;
        }
        if(!data.point || data.awaiting) {
            body.append(node('p','确认当前位置后显示附近的道路、水系与地貌。','empty'));return;
        }
        const info=data.environment;
        if(!data.point.area && data.city)body.append(node('strong','当前城市'),node('p',data.city));
        const notes=data.selected.map(p=>({name:p.name,text:relationText(data.links?.[coordinateKey(p)])})).filter(v=>v.text);
        if(notes.length) {
            body.append(node('strong','两点间的地图关系'));
            for(const v of notes.slice(0,3)) body.append(node('div','到'+v.name+'的'+v.text,'feature spatial-link'));
        }
        renderRelief(data,body);
        if(data.facts.length){
            body.append(node('strong','附近地理 · '+meters(info.radius)+'内'));
            for(const fact of data.facts) body.append(node('div',label(fact.text,48),'feature'));
            if(data.facts.some(f=>f.caution)){
                body.append(node('strong','通行提醒'),node('p','附近存在可能影响通行的地物。过河、跨轨等路线需另行核实。'));
            }
        }else{
            body.append(node('p',data.searching?'正在读取附近地图…':info?.failed?'地理服务暂不可用，点刷新重试。':
                info?'未找到可确认的地理信息。':'这条历史定位还没有环境记录，点刷新获取。'));
        }
        if(info?.partial)body.append(node('small','部分区域数据暂缺，可稍后刷新。'));
        body.append(node('small','来源 · OpenFreeMap / OpenMapTiles · © OpenStreetMap 贡献者。距离为到地物的近似直线距离。'));
        body.append(node('small',data.sendEnvironment?'按字数上限选取部分信息，可在「模型背景」查看。':'仅供查看，未向模型提供地理环境。'));
    }
    function renderAliases(data) {
        const canSave=data.point&&!data.awaiting;
        $('.alias-for').textContent=canSave?'将「'+data.point.name+'」记作':'先确认位置，即可为它保存别名。';
        $('.alias-form').hidden=!canSave;
        $('.bookmarks').classList.toggle('saved',data.aliases.some(r=>samePoint(r.point,data.point,data.world)));
        const list=$('.alias-list');
        list.replaceChildren();
        for (const item of data.aliases) {
            const row=node('div','','row'),pick=node('button',''),remove=node('button','移除');
            pick.append(node('strong',item.name),node('small',item.point.name));
            pick.onclick=()=>{draft=item.point;$('.alias-sheet').hidden=true;app.dismiss();$('main').scrollTop=0;};
            remove.onclick=()=>{
                if (remove.textContent==='确认移除') app.removeAlias(item.name);
                else remove.textContent='确认移除';
            };
            row.append(pick,remove);list.append(row);
        }
    }
    function paint(data) {
        clearTimeout(saveTimer);
        if (data.dirty && dialog.open) saveTimer=setTimeout(()=>void app.flush(),280);
        if (model && (model.pendingKey!==data.pendingKey || model.worldId!==data.worldId || model.fog!==data.fog)) draft=null;
        if(marking&&(!data.world||!data.reports.some(i=>!i.ignored&&!i.mapped&&i.mark===marking.mark&&i.index===marking.index&&i.name===marking.name)))stopMarking();
        if(reportAt&&(!data.reportTarget||reportAt.mark!==data.reportTarget.mark||reportAt.i!==data.reportTarget.i||
            reportAt.chatKey!==data.chatKey||reportAt.worldId!==data.worldId))closeReport();
        if(model&&(model.chatKey!==data.chatKey||data.local||!data.enabled))layers.forgetGoogle();
        // Display filters and prompt filters are independent. Keep all
        // available pins inspectable, even while excluding a category.
        if(data.display!==data.selected)data={...data,selected:data.display};
        model = data;
        const badge=data.awaiting==='途中' ? '（途中）' : data.awaiting || data.results.length ? '（待选点）' : '';
        for (const b of buttons) b.lastElementChild.textContent = '行迹 · 剧情地图' + (data.enabled && !data.searching ? badge : '');
        if (!data.enabled) reset();
        $('.chat').textContent = data.title;
        $('.atlas-open').disabled=!data.available || data.loading;
        $('.atlas-open span').textContent=data.world?.name || (data.local?'本地地图':'现实地图');
        $('.welcome-import').disabled=!data.available || data.loading;
        $('.welcome-import').textContent=data.local?'选择或导入地图':'自定义地图';
        $('.welcome h2').textContent=data.loading?'正在打开地图…':data.missing?'本机缺少这张地图':'把故事放在地图上';
        $('.intro').textContent=data.missing?'请导入原来的地图包，或从图库切换到其他地图。之前的足迹仍在。':
            data.local?'在自定义地图上确认位置，记录探索进度和旅程。':'跟随角色的位置，把附近地点、方向和直线距离作为背景提供给模型。';
        $('.privacy').textContent=data.local?'自定义图只查本地标注，不会联网搜索虚构地名。':'现实地图会向 Photon 发送地名和剧情坐标，并向地图服务请求图块。自定义地图使用本地文件，不读取设备定位。';
        input.placeholder=data.local?'搜索本图地点或别名':'搜索地名或输入纬度, 经度';
        setting('range').hidden=!data.local;setting('radius').hidden=data.local;
        $('.geo-options').hidden=data.local;
        $('.send-geo-help').textContent=data.local?'控制区域、海拔和地点说明。未知的海拔不做推断。':'只筛选发给模型的地理环境。附近地点单独保留，底图图层只影响画面。';
        setting('elevation').disabled=data.searching||data.local;
        for(const k of ['infoWater','infoRoads','infoLand','infoTerrain'])setting(k).disabled=!data.sendEnvironment;
        $('.tune').disabled = !data.enabled;
        setting('enabled').disabled = !data.available || data.loading || data.missing;
        setting('auto').disabled = !data.available;
        $('.start').disabled = !data.available;
        $('.start').hidden=data.loading||data.missing;
        $('.auto-start').hidden=data.loading||data.missing;
        $('.start').textContent = data.available ? '开启本聊天的地图' : '请先打开一段聊天';
        $('.welcome').hidden = data.enabled;
        $('main').hidden = !data.enabled;
        for (const field of root.querySelectorAll('[data-setting]')) {
            const value = data[field.dataset.setting];
            if (field.type === 'checkbox') field.checked = value;
            else field.value = value;
        }
        setting('locked').disabled = !data.point || Boolean(data.awaiting);
        setting('marker').disabled = setting('updates').disabled = !data.auto || !data.markerAvailable;
        $('.marker-help').textContent = !data.markerAvailable ? '需要酒馆的聊天补全模式和消息格式化接口。' :
            data.analysis.mode==='separate'?'独立解析已接管位置记录。主模型只按角色卡要求写作。':
            '主模型随回复标记玩家最终位置。聊天里隐藏标记，锁定时暂停。';
        const p = data.point;
        renderAnalysis(data);
        renderPlanner(data);
        renderEnvironment(data);
        paintJourney($('.journey-info'),data,app,p=>{draft=p;app.dismiss();$('main').scrollTop=0;},worlds.roads);
        renderAliases(data);
        personal.render(data,draft);
        const travelling = data.awaiting === '途中';
        $('.source').textContent = travelling ? '行程状态' : data.awaiting ? '待确认位置' : p ? (data.conflict?'地图参照 · ':'当前位置 · ') + data.source : '当前位置';
        $('.name').textContent = data.awaiting || p?.name || '还没定位';
        $('.address').textContent = data.awaiting ? (p ? '上次定位在' + p.name + '，已暂停发送旧背景。' : '确认前不发送地图背景。') :
            data.world ? (p?[p.kind,data.world.name,xyName(p)].filter(Boolean).join(' · '):'点击地图标注地点或设为起点。') :
            p ? [p.detail && p.detail+'（按车站定位）',p.area || pointName(p)].filter(Boolean).join(' · ') : '搜索地名、点击地图，或从最近剧情识别。';
        $('.keep').hidden = !data.awaiting || !p || !!draft;
        $('.restore').textContent = '查看候选（'+data.choiceCount+'）';
        $('.restore').hidden = !data.canRestore || !!draft;
        $('.notice').textContent = data.status || (data.failed ? '周边数据未就绪，请刷新。' : '');
        $('.notice').hidden = !$('.notice').textContent;
        $('.refresh').hidden = data.local;
        $('.refresh').disabled = !p || data.searching || Boolean(data.awaiting);
        $('.scan').disabled = data.locked || !data.auto || data.searching;
        $('.scan').title = data.locked ? '解除锁定后可识别剧情' : !data.auto ? '请在设置中开启自动定位' : '核对最近六条消息，必要时列出上轮目的地供确认';
        $('.center').disabled = !p;
        $('.places span').textContent = ' ' + data.selected.length;
        $('.journey').classList.toggle('has-plan',!!data.route);
        const list = $('.list');
        list.replaceChildren();
        if (!data.selected.length) list.append(node('p',data.searching ? '正在查询地图…' : travelling ? '尚未到站，抵达后再更新周边。' : data.awaiting ? '请在地图上确认位置，或重新识别剧情。' : !p ? '定位后，这里会列出附近地点。' : data.local?'这个范围没有可见标注。可扩大范围，或点图补充地点。':data.failed ? '暂无可用周边数据' : '没有合适的地点，可扩大范围。','empty'));
        data.selected.forEach((place, i) => {
            const btn = node('button','','place');
            const desc = node('span','');
            const link=data.local?null:data.links?.[coordinateKey(place)];
            const elevation=data.local && Number.isFinite(place.elevationM)?'海拔'+Math.round(place.elevationM)+'米':
                data.elevation && link?.rise?(link.rise>0?'地势高约':'地势低约')+Math.abs(link.rise)+'米':'';
            desc.append(node('strong', place.name),node('small',[place.kind,link?.water?'直线跨'+link.water:'',elevation].filter(Boolean).join(' · ')));
            const annotation=findPin(data.pins,place,data.world);
            if(annotation)desc.append(node('small','★ '+[annotation.name,annotation.access].filter(Boolean).join(' · '),'personal-summary'));
            const update=data.signals.get(place.name);
            if(update)desc.append(node('small',update.icon+' '+update.text,'place-report'));
            const distance = node('span','', 'away');
            distance.append(node('strong',place.display || meters(place.distance)),node('small', place.direction));
            btn.append(node('b', String(i+1),'num'),desc,distance);
            btn.onclick = () => { draft = place; app.dismiss(); $('main').scrollTop = 0; };
            list.append(btn);
        });
        $('.summary pre').textContent = data.background || '没有位置时，不向模型提供地图背景。';
        const format=$('.format-hint');
        format.hidden=!data.markerRule;
        format.querySelector('summary').textContent='附加的回合记录格式 · '+data.markerRule.length+' 字';
        format.querySelector('code').textContent=data.markerRule;
        $('.summary small').textContent = '地理背景 · '+data.background.length + ' / ' + data.budget + ' 字';
        tab(currentTab);
        const results = $('.results');
        results.replaceChildren();
        results.hidden = !data.results.length || !!draft;
        if (!results.hidden) {
            const title = node('div','','row');
            title.append(node('strong','选择地点 · '+data.results.length));
            const close = node('button','取消');
            close.onclick = () => app.dismiss();
            title.append(close);
            results.append(title);
            for (const result of data.results) {
                const item = node('button','','result');
                const gap=Number.isFinite(result.away)?'距上次位置 '+meters(result.away):'';
                const coordinates=data.local?xyName(result):pointName(result);
                item.append(node('strong',result.name),node('small',[kindName(result),gap,result.area||coordinates].filter(Boolean).join(' · ')));
                item.title=coordinates;
                item.onclick = () => { draft = result; app.dismiss(); };
                results.append(item);
            }
        }
        $('.confirm').hidden = !draft;
        if (draft) {
            $('.confirm strong').textContent = draft.name || '地图选点';
            $('.confirm small').textContent = data.local?xyName(draft):pointName(draft);
            $('.mark-world').hidden=!data.local||!!draft.pinId;$('.mark-world').textContent=draft.id?'改原图':'加到原图';
            $('.plan').hidden=!p || data.locked || !!data.awaiting || samePoint(p,draft,data.world);
            $('.choose').textContent=data.local?'定位到此':'设为当前位置';
        }
        layout();
    }
    form.onsubmit = e => {
        e.preventDefault();
        stopMarking();
        if (!input.value.trim()) return;
        draft = null;
        input.blur();
        void app.search(input.value);
    };
    $('.pin-place').onclick=()=>personal.edit(draft);
    $('.mark-world').onclick=()=>worlds.place(draft);
    $('.plan').onclick=()=>{
        const destination=draft;draft=null;input.value='';currentTab='journey';
        app.plan(destination);
        $('.journey-info').scrollTop=0;
        if(matchMedia('(max-width:720px)').matches)$('.journey-info').scrollIntoView({block:'nearest'});
    };
    $('.choose').onclick = () => {
        const p = draft;
        draft = null;
        input.value = '';
        void app.setPoint(p);
    };
    $('.cancel').onclick = () => { draft = null; if (model.canRestore) app.restoreChoices(); else paint(model); };
    $('.restore').onclick = () => {
        draft = null;
        app.restoreChoices();
        $('main').scrollTop = 0;
    };
    $('.start').onclick = () => app.set('enabled',true);
    $('.keep').onclick = () => { draft = null; app.keepPrevious(); };
    $('.close').onclick = () => dialog.close();
    dialog.onclose = () => {
        clearTimeout(saveTimer);
        void app.flush();
        reset();layout();
    };
    dialog.oncancel = e => {
        if(personal.open()){e.preventDefault();personal.close();return;}
        if(worlds.isOpen()){e.preventDefault();worlds.hide();return;}
        if(!editor.hidden){e.preventDefault();closeReport();return;}
        if(marking){e.preventDefault();stopMarking();return;}
        if (!$('.layer-sheet').hidden || !$('.alias-sheet').hidden) {
            e.preventDefault();layers.hide();$('.alias-sheet').hidden=true;return;
        }
        if (!prefs.hidden || draft || model.results.length) {
            e.preventDefault();
            if (!prefs.hidden) prefs.hidden = true;
            else { draft = null; app.dismiss(); }
        }
    };
    $('.layer-toggle').onclick=()=>{personal.close();closeReport();prefs.hidden=true;$('.alias-sheet').hidden=true;layers.toggle();};
    $('.bookmarks').onclick=()=>{
        personal.close();closeReport();prefs.hidden=true;layers.hide();
        $('.alias-sheet').hidden=false;
        $('.alias-error').textContent='';
        renderAliases(model);
        $('.alias-sheet').scrollTop=0;
    };
    $('.alias-close').onclick=()=>{$('.alias-sheet').hidden=true;};
    $('.alias-form').onsubmit=e=>{
        e.preventDefault();
        const field=$('.alias-form input'), error=app.addAlias(field.value);
        $('.alias-error').textContent=error;
        if (!error) field.value='';
    };
    $('.tune').onclick = () => {
        personal.close();
        stopMarking();closeReport();
        layers.hide();
        $('.alias-sheet').hidden=true;
        prefs.hidden = !prefs.hidden;
        confirming = false;
        $('.clear').textContent = '清空本聊天定位记录';
    };
    $('.change-prefs').onclick=()=>{
        closeSheets();
        prefs.hidden=false;
        confirming=false;
        $('.clear').textContent='清空本聊天定位记录';
        $('.adapt-control').scrollIntoView({block:'start'});
    };
    $('.planner-source').onchange=()=>app.configurePlanner($('.planner-source').value);
    const chooseAnalysis=()=>app.analysis($('.analysis-source').value,$('.analysis-mode').value);
    $('.analysis-mode').onchange=chooseAnalysis;
    $('.analysis-source').onchange=()=>{if($('.analysis-mode').value!=='off')chooseAnalysis();};
    $('.done').onclick = () => { prefs.hidden = true; };
    $('.clear').onclick = () => {
        if (!confirming) {
            $('.clear').textContent = '再次点击，确认清空';
            confirming = true;
        } else { reset(); app.clear(); }
    };
    for (const name of ['places','environment','preview','journey']) $('.'+name).onclick=()=>tab(name);
    $('.scan').onclick = () => { draft = null; void app.scan(false,true); };
    $('.refresh').onclick = () => { draft = null; void app.refresh(); };
    for (const el of root.querySelectorAll('[data-setting]')) {
        el.onchange = () => {
            draft = null;
            void app.set(el.dataset.setting, el.type === 'checkbox' ? el.checked : Number(el.value));
        };
    }
    const events = ctx.eventTypes || ctx.event_types;
    const changed = () => { layers.forgetGoogle();reset(); if (dialog.open) dialog.close(); };
    ctx.eventSource.on(events.CHAT_CHANGED, changed);
    if (events.APP_READY) ctx.eventSource.on(events.APP_READY, mount);
    mount();
    app = session(get, createProvider(fetch,undefined,createEnvironment(),createRelief()), paint,library);
    destroy = () => {
        ctx.eventSource.removeListener(events.CHAT_CHANGED, changed);
        if (events.APP_READY) ctx.eventSource.removeListener(events.APP_READY, mount);
        clearTimeout(saveTimer);
        layers.forgetGoogle();worlds.hide();library.close();app.dispose();
        dialog.onclose = null;
        if (dialog.open) dialog.close();
        map.close();
        shell.remove();
        for (const btn of buttons) btn.remove();
    };
}
