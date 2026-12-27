import {asChoice,findPin,passages,pinKinds} from './pins.js';
import {label,pointName} from './geo.js';
import {xyName} from './world.js';

export const panelHtml='<form class="prefs label-editor" hidden>'+
    '<div class="row"><h3>本聊天标注</h3><button type="button" class="label-back">取消</button></div>'+
    '<small class="label-anchor"></small>'+
    '<label class="label-input">地点名称<input class="label-name" maxlength="30" required autocomplete="off" placeholder="给这里起个名字"></label>'+
    '<label>类型<select class="label-kind"></select></label>'+
    '<div class="label-access"><label>通行<select class="label-traffic"></select></label><div class="label-shortcuts"></div></div>'+
    '<label class="switch"><input type="checkbox" class="label-share"><i></i>允许写入模型背景</label>'+
    '<small class="label-help"></small><small class="label-error" role="alert"></small>'+
    '<div class="row"><button type="button" class="remove-label">删除</button><button type="submit" class="primary save-label">保存标注</button></div></form>';
export function pinPanel(root,{app,closeSheets,show,done}){
    const $=q=>root.querySelector(q),box=$('.label-editor'),input=$('.label-name'),kind=$('.label-kind');
    const access=$('.label-traffic'),share=$('.label-share'),error=$('.label-error'),remove=$('.remove-label');
    let draft=null,confirm=false;
    for(const v of pinKinds)kind.add(new Option(v,v));
    for(const v of passages)access.add(new Option(v||'未设置',v));
    function reset(){confirm=false;remove.textContent='删除';error.textContent=''}
    function hints(){
        reset();
        $('.label-help').textContent=share.checked?'相关时提供名称、类型和通行条件。还受地点分类和地理环境开关限制。':
            '仅自己看。保存在这段聊天里，分享聊天存档时会包含标注。';
        for(const btn of $('.label-shortcuts').children)btn.setAttribute('aria-pressed',String(access.value===btn.textContent));
    }
    function shortcuts(){
        const choices=kind.value==='渡口'||kind.value==='码头'?['通行','停航','需许可']:
            ['桥梁','道路','车站'].includes(kind.value)?['禁止通行','仅步行','车辆禁行']:['通行','受限','需许可'];
        const bar=$('.label-shortcuts');bar.replaceChildren();
        for(const text of choices){
            const button=document.createElement('button');button.type='button';button.textContent=text;
            button.onclick=()=>{access.value=access.value===text?'':text;hints()};
            bar.append(button);
        }
        hints();
    }
    share.onchange=hints;input.oninput=reset;access.onchange=hints;kind.onchange=shortcuts;
    function close(){draft=null;box.hidden=true;input.value='';reset()}
    function edit(p){
        const target=app().pinTarget(p);
        if(!target)return;
        closeSheets();
        draft=target;
        const initial=target.initial;
        input.value=initial.name;kind.value=initial.kind;access.value=initial.access;share.checked=initial.shared;
        box.hidden=false;
        remove.hidden=!target.id;
        $('.save-label').textContent=target.id?'保存修改':'保存标注';
        $('.label-anchor').textContent=(target.point.name||(target.map?xyName(p):pointName(p)))+' · 不移动角色，不改原图';
        shortcuts();box.scrollTop=0;
        if(!initial.name)input.focus({preventScroll:true});
    }
    function commit(fields){
        const problem=app().applyPin(draft,fields);
        if(problem){error.textContent=problem;return}
        close();done();
    }
    $('.label-back').onclick=close;
    box.onsubmit=e=>{e.preventDefault();commit({name:input.value,kind:kind.value,access:access.value,shared:share.checked})};
    remove.onclick=()=>{
        if(!confirm){confirm=true;remove.textContent='确认删除';return}
        commit(null);
    };
    function render(data,selected){
        if(draft&&(draft.key!==data.chatKey||draft.map!==data.worldId||!data.enabled))close();
        const existing=findPin(data.pins,selected,data.world);
        $('.pin-place').textContent=existing?'改标注':'标注';
        $('.pin-place').title=existing?'编辑「'+existing.name+'」':'只在本聊天标注此处';
        const current=data.point&&!data.awaiting;
        $('.pin-current').disabled=!current;
        $('.pin-current').textContent=current&&findPin(data.pins,data.point,data.world)?'修改此处':'标注此处';
        $('.pin-current').onclick=()=>{if(current)edit(data.point)};
        $('.pin-counter').textContent='本聊天标注 · '+data.pins.length;
        const list=$('.label-list');list.replaceChildren();
        if(!data.pins.length){
            const hint=document.createElement('small');hint.textContent='点地图或附近地点，再选「标注」。';list.append(hint);
        }
        for(const item of data.pins){
            const row=document.createElement('div'),button=document.createElement('button'),modify=document.createElement('button');
            row.className='row';
            const title=document.createElement('strong'),info=document.createElement('small');
            title.textContent=label(item.name,30);
            info.textContent=[item.kind,item.access,item.shared?'按需提供':'仅自己看'].filter(Boolean).join(' · ');
            button.append(title,info);button.className='show-label';button.onclick=()=>show(asChoice(item));
            modify.textContent='编辑';modify.className='edit-label';modify.onclick=()=>edit(item.point);
            row.append(button,modify);list.append(row);
        }
    }
    return {render,close,edit,open:()=>!!draft};
}
