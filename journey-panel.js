import {meters} from './geo.js';
import {speeds} from './world.js';
import {durationText} from './journey.js';

function item(tag,text,css) {
    const el=document.createElement(tag);
    if(text!=null)el.textContent=text;
    if(css)el.className=css;
    return el;
}
function button(name,css,fn) {
    const el=item('button',name,css);
    el.type='button';el.onclick=fn;
    return el;
}
function check(text,checked,fn,css) {
    const label=item('label',null,'trip-check'), field=item('input',null,css);
    field.type='checkbox';field.checked=checked;
    field.onchange=()=>fn(field.checked);label.append(field,text);return label;
}
function modeControl(card,route,app) {
    const row=item('div',null,'trip-mode');
    const mode=item('select',null,'travel-mode');
    mode.setAttribute('aria-label','出行方式');
    for(const key of Object.keys(speeds))mode.add(new Option(key,key));
    mode.value=route.mode;
    const speed=item('input',null,'travel-speed');
    speed.type='number';speed.step='any';speed.min='0.01';speed.max='100000';speed.value=route.speed;
    speed.setAttribute('aria-label','预计时速（公里）');
    mode.onchange=()=>app.plan(route.to,mode.value,speeds[mode.value],true);
    speed.onchange=()=>{
        if(!speed.value || !speed.checkValidity()){speed.value=route.speed;return;}
        app.plan(route.to,mode.value,Number(speed.value),true);
    };
    row.append(mode);
    if (route.km!==null) row.append(speed,item('small','公里/时'));
    card.append(row);
}

export function paintJourney(body,data,app,pick,showEditor) {
    const {route,journey:j,world}=data;
    const position=body.scrollTop;
    body.replaceChildren();
    if (!data.enabled)return;
    if (route) {
        const travelling=data.moving||data.awaiting==='途中';
        const card=item('section',null,'trip-plan');
        card.append(item('small',travelling?'在途 · 旧周边已暂停':j.plan.transfer?'中转停留 · 等待下一程':'计划中 · 尚未移动'),
            item('strong',route.from.name+' → '+route.to.name,'destination'));
        const value=route.km===null?route.offset.display:meters(Math.round(route.km*1000));
        const total=item('div',route.offset.direction+' · '+(route.authored?'路线 ':'直线 ')+value+
            (route.hours!==null?' · 约'+durationText(route.hours):''),'trip-metrics');
        card.append(total);
        if (route.authored) {
            for(const leg of route.legs)card.append(item('div',leg.mode+'至'+leg.to.name+' · '+leg.km+' 公里 · '+(leg.fixed?'':'约')+durationText(leg.hours),'trip-leg'));
            if (!travelling && !data.locked)card.append(button('改用直线估算','direct-mode',()=>app.plan(route.to,'步行',5,true)));
        } else {
            if (!travelling && !data.locked) {
                modeControl(card,route,app);
                if(world?.routes.length && j.plan.direct)card.append(button('优先使用图中交通线','network-mode',()=>app.plan(route.to,route.mode,route.speed)));
            } else card.append(item('small',route.mode+(route.km!==null?' · 每小时 '+route.speed+' 公里':'')));
            card.append(item('small',route.km===null?'未设置比例尺，无法推算耗时。':'按直线和时速估算，实际道路与通行情况未知。'));
        }
        card.append(check('把行程提示发给模型',data.sendTrip,v=>app.set('sendTrip',v),'trip-send'));
        const actions=item('div',null,'trip-buttons');
        const go=button(travelling?'确认抵达':j.plan.transfer?'继续出发':'出发','primary depart',()=>travelling?app.arrive():app.depart());
        go.disabled=data.locked || data.searching || Boolean(data.awaiting&&!travelling);
        actions.append(go,button(travelling?'撤销行程':'取消计划','drop-plan',()=>app.cancelPlan()));
        card.append(actions);
        if (data.locked)card.append(item('small','解锁位置后可继续行旅。'));
        body.append(card);
    }
    const stats=item('div',null,'travel-stats');
    stats.append(item('strong','到访 '+j.unique+' 处'),item('small',j.km===null?j.stops.length+' 次落点':'累计直线 '+meters(Math.round(j.km*1000))));
    body.append(stats);
    if(j.routesKm>0) {
        body.append(item('div','已走线路 '+meters(Math.round(j.routesKm*1000))+' · 预计'+durationText(j.routesHours),'trip-metrics routes-total'));
    }
    if(world) {
        const box=item('div',null,'discovery');
        box.append(item('span','发现 '+data.visible.length+' / '+world.places.length+' 处标注'));
        const progress=item('progress');progress.max=Math.max(1,world.places.length);progress.value=data.visible.length;
        progress.setAttribute('aria-label','已发现地点');box.append(progress);body.append(box);
    }
    const options=item('div',null,'trip-options');
    options.append(check('显示足迹',data.tracks,v=>app.set('tracks',v),'trip-tracks'));
    if (world) {
        const fog=check('探索迷雾',data.fog,v=>app.set('fog',v),'trip-fog');
        fog.querySelector('input').disabled=data.moving;
        if(data.moving)fog.title='抵达或撤销行程后可切换';
        options.append(fog);
    }
    body.append(options);
    if(world && data.fog)body.append(item('small','在图上确认落点后，揭开周围图宽 13% 的区域。未发现的标注不进入背景。'));
    if (!route && j.stops.length<2)body.append(item('p',!data.point||data.awaiting?'先确认当前位置，再选下一站。':'点地图、附近地点或下方足迹，选择「规划」来比较行程。','trip-help'));
    if(world) body.append(button('编辑地图交通线','routes-link',showEditor));
    if(j.stops.length) {
        body.append(item('h4','最近足迹','trail-title'));
        const list=item('ol',null,'trail-list');
        let shown=0;
        const more=button('更早的足迹','earlier-stops',()=>drawMore());
        function drawMore() {
            const limit=Math.min(shown+18,j.stops.length);
            while(shown<limit) {
                const v=j.stops[j.stops.length-1-shown++], row=item('li');
                const pickStop=button('','visit',()=>pick(v.point));
                const where=item('div');
                where.append(item('strong',v.point.name),item('small',v.leg?'向'+v.leg.direction+' · 直线'+v.leg.display:'起点'));
                if(v.travel) {
                    const t=v.travel;
                    const km=Number.isFinite(t.km)?' · '+(t.authored?'路线':'直线')+meters(Math.round(t.km*1000)):'';
                    const time=Number.isFinite(t.hours)?' · 预计'+durationText(t.hours):'';
                    where.append(item('small',t.modes+km+time,'past-trip'));
                }
                pickStop.append(where,item('small',v.i<0?'开场':'第 '+(v.i+1)+' 条'));
                row.append(pickStop);list.append(row);
            }
            more.hidden=shown>=j.stops.length;
        }
        drawMore();body.append(list,more);
    }
    body.scrollTop=position;
}
