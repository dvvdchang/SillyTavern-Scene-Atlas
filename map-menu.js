import { googleSource } from './google.js';
import { preferences, BASES, LAYERS, tileSource } from './layers.js';

export function layerMenu(root, ctx, changed) {
    const $=q=>root.querySelector(q);
    const panel=$('.layer-sheet'), opener=$('.layer-toggle');
    const options={...preferences(ctx.extensionSettings?.sceneAtlasDisplay),sources:{},google:googleSource()};
    const credit=$('.source-credit'), address=$('.source-url');
    let mode=options.base;
    panel.querySelector('.base-choices').innerHTML=Object.entries(BASES).map(([key,name])=>
        '<button data-base="'+key+'"><span class="chip '+key+'"></span>'+name+'</button>').join('');
    panel.querySelector('.show-choices').innerHTML=Object.entries(LAYERS).map(([key,name])=>
        '<label><input type="checkbox" data-layer="'+key+'">'+name+'</label>').join('');
    const sourceFor=k=>k==='hybrid'?'satellite':k;
    function display(next){
        mode=next;
        const plain=['classic','satellite','terrain','google'].includes(mode);
        opener.title='地图图层 · '+BASES[mode];
        $('.map-mode').textContent=BASES[mode];
        for(const el of panel.querySelectorAll('button[data-base]')) {
            el.setAttribute('aria-pressed',String(el.dataset.base===mode));
            const key=sourceFor(el.dataset.base);
            el.classList.toggle('needs-source',key==='google'?!options.google.active:['satellite','terrain'].includes(key)&&!options.sources[key]);
        }
        for(const input of panel.querySelectorAll('[data-layer]')){
            const key=input.dataset.layer;
            input.checked=options.layers[key];
            input.disabled=!['dots','radius','player'].includes(key) && (plain||
                (mode==='hybrid'&&!['labels','roads'].includes(key)));
        }
        $('.show-hint').textContent=plain?'图片底图只支持开关行迹标记。':'只影响地图显示。发给模型的内容在地图设置里调整。';
    }
    function save(){
        if(ctx.extensionSettings && ctx.saveSettingsDebounced){
            const base=['satellite','terrain','hybrid','google'].includes(options.base)?'standard':options.base;
            ctx.extensionSettings.sceneAtlasDisplay={base,layers:{...options.layers}};
            ctx.saveSettingsDebounced();
        }
    }
    const google=$('.google-form'),apiKey=$('.google-key'),area=$('.google-region');
    function closeGoogle(){google.hidden=true;apiKey.value='';$('.google-error').textContent=''}
    function forgetGoogle(){
        closeGoogle();
        options.google.clear();
        if(options.base==='google'){options.base='standard';display('standard')}
    }
    function editGoogle(){
        $('.source-form').hidden=true;
        address.value=credit.value='';
        closeGoogle();google.hidden=false;
        area.value=navigator.language.match(/-([A-Za-z]{2})$/)?.[1].toUpperCase()||'';
        apiKey.focus({preventScroll:true});google.scrollIntoView({block:'nearest'});
    }
    $('.google-cancel').onclick=closeGoogle;
    google.onsubmit=e=>{
        e.preventDefault();
        try{
            options.google.configure(apiKey.value,area.value,$('.google-roads').checked,$('.google-hidpi').checked);
            closeGoogle();options.base='google';display('google');save();hide();changed(true);
        }catch(error){$('.google-error').textContent=error.message}
    };
    function editSource(key){
        closeGoogle();
        const form=$('.source-form');
        form.hidden=false;
        form.dataset.base=key;
        $('.source-title').textContent=BASES[sourceFor(key)]+'图源';
        address.value='';credit.value='';
        $('.source-error').textContent='';
        address.focus();
    }
    function apply(base){
        if(base==='google')return editGoogle();
        closeGoogle();
        const key=sourceFor(base);
        if(['satellite','terrain'].includes(key)&&!options.sources[key])return editSource(base);
        $('.source-form').hidden=true;
        address.value=credit.value='';
        if(options.base==='google')options.google.clear();
        options.base=base;
        display(base);changed(true);save();
    }
    panel.onclick=e=>{
        const btn=e.target.closest('button[data-base]');
        if(btn)apply(btn.dataset.base);
    };
    panel.onchange=e=>{
        const key=e.target.dataset.layer;
        if(!Object.hasOwn(LAYERS,key))return;
        options.layers[key]=e.target.checked;
        changed(false);save();
    };
    $('.source-form').onsubmit=e=>{
        e.preventDefault();
        const base=e.currentTarget.dataset.base;
        try{
            options.sources[sourceFor(base)]=tileSource(address.value,credit.value);
            address.value=credit.value='';
            apply(base);
        }catch(error){$('.source-error').textContent=error.message;}
    };
    $('.source-cancel').onclick=()=>{$('.source-form').hidden=true;address.value=credit.value='';};
    $('.edit-sat').onclick=()=>editSource('satellite');
    $('.edit-terrain').onclick=()=>editSource('terrain');
    $('.source-clear').onclick=()=>{
        options.sources={};
        address.value=credit.value='';
        apply('standard');
    };
    function hide(){
        closeGoogle();panel.hidden=true;
        $('.source-form').hidden=true;
        address.value=credit.value='';
        opener.setAttribute('aria-expanded','false');
    }
    $('.layer-close').onclick=hide;
    display(mode);
    return {options,hide,display,forgetGoogle,toggle(){
        if (!panel.hidden) return hide();
        panel.hidden=false;
        opener.setAttribute('aria-expanded','true');
        display(mode);
    }};
}
