import { session, radii } from './session.js';
import { createProvider } from './provider.js';
import { mapView } from './map.js';
import { meters, pointName } from './geo.js';

const paths = {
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
    '<label class="switch"><input type="checkbox" data-setting="enabled"><i></i>本聊天启用</label>' +
    icon('tune', 'tune', '地图设置') + icon('close', 'x','关闭地图') + '</header>' +
    '<section class="welcome"><div class="compass">' + svg('compass') + '</div><h2>把故事放在地图上</h2>' +
    '<p class="intro">在这段聊天里跟随角色的位置，把附近地点、方向和直线距离作为背景提供给模型。</p>' +
    '<label class="switch auto-start"><input type="checkbox" data-setting="auto"><i></i>自动识别剧情位置</label>' +
    '<button class="start primary">开启本聊天的地图</button>' +
    '<small>开启后，地名和剧情坐标会发给 Photon，底图由 OpenStreetMap 提供。自动识别会读取本聊天的位置变量和最近消息。不读取设备定位，不上传整段聊天。</small></section>' +
    '<main hidden><section class="map" aria-label="可拖动地图，点选后确认位置">' +
    '<div class="tiles"></div><div class="marks"></div>' +
    '<form class="search"><input type="search" placeholder="搜索地名或输入纬度, 经度" aria-label="搜索地点" maxlength="48" autocomplete="off">' +
    '<button title="搜索" aria-label="搜索">' + svg('search') + '</button></form>' +
    '<div class="results" hidden></div>' +
    '<div class="controls">' + icon('plus','plus','放大') + icon('minus','minus','缩小') + icon('center','center','回到当前位置') + '</div>' +
    '<button class="tile-error" hidden>底图未加载 · 重试</button>' +
    '<div class="confirm" hidden><div><strong></strong><small></small></div><button class="primary choose">设为当前位置</button>' +
    icon('cancel','x','取消选点') + '</div>' +
    '<span class="scale"></span><a class="credit" href="https://www.openstreetmap.org/copyright" rel="noopener noreferrer" target="_blank">© OpenStreetMap 贡献者</a></section>' +
    '<aside><section class="current"><div class="row"><span class="descriptor">' + svg('pin') + '<span class="source">当前位置</span></span>' +
    '<label class="switch"><input type="checkbox" data-setting="locked"><i></i>锁定</label></div>' +
    '<h2 class="name"></h2><p class="address"></p>' +
    '<div class="notice" role="status" hidden></div><button class="keep" hidden>仍在原地</button></section>' +
    '<div class="row tabs"><button class="places active">附近<span></span></button><button class="preview">模型背景</button>' +
    icon('refresh','refresh','刷新周边') + '</div><section class="list"></section>' +
    '<section class="summary" hidden><pre></pre><small></small></section>' +
    '<footer><select class="range" aria-label="附近范围" data-setting="radius"></select><button class="scan">' + svg('compass') + '识别剧情</button></footer></aside></main>' +
    '<section class="prefs" hidden><h3>本聊天设置</h3><label class="switch"><input type="checkbox" data-setting="auto"><i></i>自动识别剧情位置</label>' +
    '<small>本地匹配位置变量、中文位置栏和到达语句。遇到同名或远距离跳转，等待你选点。锁定时暂停跟随。</small>' +
    '<label class="switch"><input type="checkbox" data-setting="assist"><i></i>本机 Ollama 辅助定位</label>' +
    '<small>规则没认出移动时，将一句剧情交给本机 qwen3.5:4b，最多等 12 秒。地名仍需在线查图。换聊天或刷新后自动关闭。</small>' +
    '<label>附近地点上限<select data-setting="count"></select></label>' +
    '<label>背景字数上限<select data-setting="budget"></select></label>' +
    '<small>设置和最近的定位记录随聊天保存。附近数据为地图服务返回的样本，距离不代表实际路线。</small>' +
    '<button class="clear">清空本聊天定位记录</button><button class="primary done">完成</button></section></dialog>';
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
    const dialog = $('dialog'), prefs = $('.prefs'), form = $('.search'), input = $('input[type=search]');
    const setting = key => $('[data-setting="' + key + '"]');
    for (const n of radii) setting('radius').add(new Option('周围 ' + meters(n), n));
    for (let n = 1; n <= 12; n++) setting('count').add(new Option(n + ' 个', n));
    for (const n of [120, 150, 200, 240, 300, 400, 500]) setting('budget').add(new Option(n + ' 字', n));

    let draft = null, model, app, onPreview = false, confirming = false;
    const buttons = [];
    const layout = () => map.update(model, draft, dialog.open);
    const map = mapView($('.map'), p => {
        draft = p;
        app.dismiss();
        if (matchMedia('(max-width: 720px)').matches) $('main').scrollTop = 0;
    });
    function reset() {
        draft = null;
        confirming = false;
        input.value = '';
        prefs.hidden = true;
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
    function tab(preview) {
        onPreview = preview;
        $('.list').hidden = preview;
        $('.summary').hidden = !preview;
        $('.places').classList.toggle('active', !preview);
        $('.preview').classList.toggle('active', preview);
    }
    function paint(data) {
        model = data;
        for (const b of buttons) b.lastElementChild.textContent = '行迹 · 剧情地图' + (data.enabled && (data.awaiting || data.results.length) && !data.searching ? '（待选点）' : '');
        if (!data.enabled) reset();
        $('.chat').textContent = data.title;
        $('.tune').disabled = !data.enabled;
        setting('enabled').disabled = !data.available;
        setting('auto').disabled = !data.available;
        $('.start').disabled = !data.available;
        $('.start').textContent = data.available ? '开启本聊天的地图' : '请先打开一段聊天';
        $('.welcome').hidden = data.enabled;
        $('main').hidden = !data.enabled;
        for (const field of root.querySelectorAll('[data-setting]')) {
            const value = data[field.dataset.setting];
            if (field.type === 'checkbox') field.checked = value;
            else field.value = value;
        }
        setting('locked').disabled = !data.point || Boolean(data.awaiting);
        setting('assist').disabled = !data.auto;
        const p = data.point;
        $('.source').textContent = data.awaiting ? '待确认位置' : p ? '当前位置 · ' + data.source : '当前位置';
        $('.name').textContent = data.awaiting || p?.name || '还没定位';
        $('.address').textContent = data.awaiting ? (p ? '上次定位在' + p.name + '，已暂停发送旧背景。' : '确认前不发送地图背景。') :
            p ? p.area || pointName(p) : '搜索地名、点击地图，或从最近剧情识别。';
        $('.keep').hidden = !data.awaiting || !p;
        $('.notice').textContent = data.status || (data.failed ? '周边数据未就绪，请刷新。' : '');
        $('.notice').hidden = !$('.notice').textContent;
        $('.refresh').disabled = !p || data.searching || Boolean(data.awaiting);
        $('.scan').disabled = data.locked || !data.auto || data.searching;
        $('.scan').title = data.locked ? '解除锁定后可识别剧情' : !data.auto ? '请在设置中开启自动定位' : '查看最近六条消息';
        $('.center').disabled = !p;
        $('.places span').textContent = ' ' + data.selected.length;
        const list = $('.list');
        list.replaceChildren();
        if (!data.selected.length) list.append(node('p',data.searching ? '正在查询地图…' : data.awaiting ? '请在地图上确认位置，或重新识别剧情。' : !p ? '定位后，这里会列出附近地点。' : data.failed ? '暂无可用周边数据' : '没有合适的地点，可扩大范围。','empty'));
        data.selected.forEach((place, i) => {
            const btn = node('button','','place');
            const desc = node('span','');
            desc.append(node('strong', place.name), node('small',place.kind));
            const distance = node('span','', 'away');
            distance.append(node('strong', meters(place.distance)),node('small', place.direction));
            btn.append(node('b', String(i+1),'num'),desc,distance);
            btn.onclick = () => { draft = place; app.dismiss(); $('main').scrollTop = 0; };
            list.append(btn);
        });
        $('.summary pre').textContent = data.background || '没有位置时，不向模型提供地图背景。';
        $('.summary small').textContent = data.background.length + ' / ' + data.budget + ' 字 · 随生成发送，不改聊天正文';
        tab(onPreview);
        const results = $('.results');
        results.replaceChildren();
        results.hidden = !data.results.length || !!draft;
        if (!results.hidden) {
            const title = node('div','','row');
            title.append(node('strong','选择地点'));
            const close = node('button','取消');
            close.onclick = () => app.dismiss();
            title.append(close);
            results.append(title);
            for (const result of data.results) {
                const item = node('button','','result');
                item.append(node('strong',result.name),node('small',[result.area,pointName(result)].filter(Boolean).join(' · ')));
                item.onclick = () => { draft = result; app.dismiss(); };
                results.append(item);
            }
        }
        $('.confirm').hidden = !draft;
        if (draft) {
            $('.confirm strong').textContent = draft.name || '地图选点';
            $('.confirm small').textContent = pointName(draft);
        }
        layout();
    }
    form.onsubmit = e => {
        e.preventDefault();
        if (!input.value.trim()) return;
        draft = null;
        input.blur();
        void app.search(input.value);
    };
    $('.choose').onclick = () => {
        const p = draft;
        draft = null;
        input.value = '';
        void app.setPoint(p);
    };
    $('.cancel').onclick = () => { draft = null; paint(model); };
    $('.start').onclick = () => app.set('enabled',true);
    $('.keep').onclick = () => { draft = null; app.keepPrevious(); };
    $('.close').onclick = () => dialog.close();
    dialog.onclose = () => { reset(); layout(); };
    dialog.oncancel = e => {
        if (!prefs.hidden || draft || model.results.length) {
            e.preventDefault();
            if (!prefs.hidden) prefs.hidden = true;
            else { draft = null; app.dismiss(); }
        }
    };
    $('.tune').onclick = () => {
        prefs.hidden = !prefs.hidden;
        confirming = false;
        $('.clear').textContent = '清空本聊天定位记录';
    };
    $('.done').onclick = () => { prefs.hidden = true; };
    $('.clear').onclick = () => {
        if (!confirming) {
            $('.clear').textContent = '再次点击，确认清空';
            confirming = true;
        } else { reset(); app.clear(); }
    };
    $('.places').onclick = () => tab(false);
    $('.preview').onclick = () => tab(true);
    $('.scan').onclick = () => { draft = null; void app.scan(); };
    $('.refresh').onclick = () => { draft = null; void app.refresh(); };
    for (const el of root.querySelectorAll('[data-setting]')) {
        el.onchange = () => {
            draft = null;
            void app.set(el.dataset.setting, el.type === 'checkbox' ? el.checked : Number(el.value));
        };
    }
    const events = ctx.eventTypes || ctx.event_types;
    const changed = () => { reset(); if (dialog.open) dialog.close(); };
    ctx.eventSource.on(events.CHAT_CHANGED, changed);
    if (events.APP_READY) ctx.eventSource.on(events.APP_READY, mount);
    mount();
    app = session(get, createProvider(), paint);
    destroy = () => {
        ctx.eventSource.removeListener(events.CHAT_CHANGED, changed);
        if (events.APP_READY) ctx.eventSource.removeListener(events.APP_READY, mount);
        app.dispose();
        dialog.onclose = null;
        if (dialog.open) dialog.close();
        map.close();
        shell.remove();
        for (const btn of buttons) btn.remove();
    };
}
