const THEMES = { standard:'liberty', dark:'liberty', light:'positron' };
export const BASES = {
    standard:'标准', light:'简洁', dark:'暗色', classic:'经典',
    satellite:'卫星', hybrid:'卫星混合', terrain:'地形', google:'Google 卫星',
};
export const LAYERS = {
    player:'我的位置', radius:'周边范围', dots:'地点编号', labels:'地名',
    roads:'道路', transit:'轨道交通', water:'水系', buildings:'建筑', poi:'地标', green:'绿地',
};

export function preferences(raw={}) {
    const base = Object.hasOwn(THEMES,raw?.base) || raw?.base==='classic' ? raw.base : 'standard';
    const layers = Object.fromEntries(Object.keys(LAYERS).map(k=>[k,raw?.layers?.[k]!==false]));
    return {base,layers};
}

// An imported chat cannot specify a remote host. Only the explicit, temporary source form can.
export function tileSource(template, credit) {
    const text = template.trim();
    if (!['{z}','{x}','{y}'].every(s=>text.includes(s)) || /[{}]/.test(text.replace(/\{[zxy]\}/g,'')))
        throw Error('地址需要包含 {z}、{x}、{y}。');
    let url;
    try { url = new URL(text); } catch { throw Error('请输入完整的 HTTPS 地址。'); }
    if (url.protocol !== 'https:' || url.username || url.password || url.hash ||
        !text.startsWith('https://' + url.host + '/') || /[\s\\]/.test(text))
        throw Error('请使用 HTTPS 图片地址，域名固定，且不含账号或空格。');
    if (!credit.trim()) throw Error('请填写地图提供方要求的署名。');
    return { template:text, credit:credit.trim().slice(0,100) };
}

export function layerGroup(layer) {
    const src=layer['source-layer'];
    if (src==='poi') return layer.id.includes('transit') ? 'transit' : 'poi';
    if (src==='water' || src==='waterway' || src==='water_name') return 'water';
    if (src==='transportation' || src==='transportation_name')
        return /rail|transit/.test(layer.id) ? 'transit' : 'roads';
    if (src==='building') return 'buildings';
    if (src==='landcover' || src==='park' || (src==='landuse' && /park|green|grass|wood|pitch/.test(layer.id))) return 'green';
    return '';
}

function visible(layer,layers) {
    const category=layerGroup(layer);
    return layer.layout?.visibility!=='none' && (!category || layers[category]) &&
        (layers.labels || layer.type!=='symbol' || !layer.layout?.['text-field']);
}

async function styleFor(theme, signal) {
    const response = await fetch('https://tiles.openfreemap.org/styles/'+(THEMES[theme]||'liberty'),
        { signal, credentials:'omit', referrerPolicy:'no-referrer' });
    if (!response.ok) throw Error('Style unavailable');
    const style = await response.json();
    style.layers=style.layers.filter(l=>!l.id.includes('shield') && (theme!=='dark'||l.type!=='raster'));
    if (theme==='hybrid') style.layers=style.layers.filter(l=>l.type==='symbol'|| (l.type==='line' && layerGroup(l)==='roads' && /trunk|primary|motorway/.test(l.id)));
    for (const layer of style.layers) {
        if(layer.id==='poi_transit') layer.minzoom=Math.max(layer.minzoom||0,15);
        const group=layerGroup(layer);
        if (theme==='dark') {
            const paint=layer.paint??={};
            if (layer.type==='background') paint['background-color']='#16242d';
            if (layer.type==='fill') {
                delete paint['fill-pattern'];
                paint['fill-color']=({water:'#124966',green:'#21463d',buildings:'#384a54'})[group]||'#24333e';
                if(paint['fill-outline-color'])paint['fill-outline-color']='#465964';
            }
            if (layer.type==='fill-extrusion') paint['fill-extrusion-color']='#354b58';
            if (layer.type==='line') paint['line-color']=layer.id.includes('casing')?'#17242c':
                group==='water'?'#286284':group==='transit'?'#92a8af':/trunk|primary|motorway/.test(layer.id)?'#bf9858':'#506774';
            if (layer.type==='symbol') Object.assign(paint,{'text-color':'#dfedee','text-halo-color':'#172831','text-halo-width':1.3});
        }
        if (layer.type!=='symbol' || !layer.layout?.['text-field'] || /shield/.test(layer.id)) continue;
        layer.layout['text-field']=['coalesce',['get','name:zh-Hans'],['get','name:zh'],['get','name'],['get','name:en']];
        if (layer.layout['text-font']?.includes('Noto Sans Italic'))layer.layout['text-font']=['Noto Sans Regular'];
        if (theme==='hybrid') {
            layer.paint={...layer.paint,'text-color':'#fff','text-halo-color':'#142926','text-halo-width':1.5};
        }
        if (layer['source-layer']==='transportation_name') layer.layout['text-size']=14;
    }
    return style;
}

// The map and the DOM overlay share the same north-up Mercator viewport.
// MapLibre measures zoom in 512px units; the stored raster camera uses 256px.
export function vectorSurface(el,notify) {
    let instance, controller, timeout, view, style, active, flags, dimensions, lastFlags;
    function stop() {
        clearTimeout(timeout);
        controller?.abort();
        controller=null;
        instance?.remove();
        instance=null; active=null; style=null; lastFlags=null; dimensions=null;
        el.replaceChildren();
    }
    function sync() {
        if (!instance || !view) return;
        const {center,zoom,w,h}=view;
        if (dimensions!==w+'x'+h) { instance.resize(); dimensions=w+'x'+h; }
        const c=instance.getCenter();
        if (Math.abs(c.lng-center.lon)>1e-8 || Math.abs(c.lat-center.lat)>1e-8 || Math.abs(instance.getZoom()-zoom+1)>1e-6)
            instance.jumpTo({center:[center.lon,center.lat],zoom:zoom-1});
        const key=JSON.stringify(flags);
        if (style && key!==lastFlags && instance.isStyleLoaded()) {
            for (const layer of style.layers) {
                const vis=visible(layer,flags)?'visible':'none';
                if ((instance.getLayoutProperty(layer.id,'visibility')||'visible')!==vis)
                    instance.setLayoutProperty(layer.id,'visibility',vis);
            }
            lastFlags=key;
        }
    }
    async function launch(theme) {
        stop();
        active=theme;
        controller=new AbortController();
        const {signal}=controller;
        const fail=()=>{
            if (signal.aborted) return;
            stop();
            notify('fallback');
        };
        notify('loading');
        timeout=setTimeout(fail,14000);
        try {
            const [lib,definition]=await Promise.all([import('./vendor/maplibre-gl.mjs'),styleFor(theme,signal)]);
            if(signal.aborted) return;
            const {center,zoom}=view;
            style=definition;
            instance=new lib.Map({
                container:el, style:definition, interactive:false, attributionControl:false, trackResize:false,
                center:[center.lon,center.lat],zoom:zoom-1, fadeDuration:0, maxTileCacheSize:64,
                pixelRatio:Math.min(3,window.devicePixelRatio||1), localIdeographFontFamily:'Microsoft YaHei, PingFang SC, sans-serif',
                transformRequest:url=>{
                    if (new URL(url).origin !== 'https://tiles.openfreemap.org') throw Error('Unexpected map host');
                    return {url,credentials:'omit'};
                },
            });
            instance.on('webglcontextlost',fail);
            instance.on('error',event=>{
                if (!signal.aborted && (event.sourceId==='openmaptiles' || !instance.getStyle())) fail();
            });
            instance.on('load',()=>{ if(!signal.aborted){ clearTimeout(timeout); sync(); notify('ready'); } });
            instance.on('idle',()=>{if(!signal.aborted && lastFlags!==JSON.stringify(flags))sync()});
        } catch { fail(); }
    }
    return {
        update(theme,layers,camera){
            view=camera;flags=layers;
            if (theme!==active) void launch(theme);
            else sync();
        },
        stop,
    };
}
