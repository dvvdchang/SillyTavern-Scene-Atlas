import {clamp, meters} from './geo.js';
import {reach} from './world.js';
import {asChoice,findPin} from './pins.js';

function drawing(canvas,w,h) {
    const scale=Math.min(2,window.devicePixelRatio||1);
    canvas.width=Math.round(w*scale);canvas.height=Math.round(h*scale);
    const pen=canvas.getContext('2d');
    pen.scale(scale,scale);
    return pen;
}
function line(pen,points,xy,color,dash,width) {
    if (points.length<2) return;
    pen.save();pen.beginPath();
    points.forEach((p,i)=>{const pos=xy(p);if(i)pen.lineTo(pos.x,pos.y);else pen.moveTo(pos.x,pos.y);});
    pen.lineJoin=pen.lineCap='round';
    pen.strokeStyle='rgba(255,255,244,.7)';pen.lineWidth=width+2;pen.stroke();
    pen.strokeStyle=color;pen.setLineDash(dash);pen.lineWidth=width;pen.stroke();pen.restore();
}
function disk(pen,pt,r,color) {
    pen.fillStyle=color;
    pen.beginPath();pen.arc(pt.x,pt.y,r,0,Math.PI*2);pen.fill();
}
function drawJourney(pen,data,xy) {
    if (data.tracks) {
        const points=data.journey.stops.map(stop=>stop.point);
        line(pen,points,xy,'#00796b',[3,5],2.2);
        for (const p of data.journey.visited) {
            disk(pen,xy(p),5,'#f9f4db');disk(pen,xy(p),3.5,'#007465');
        }
    }
    const route=data.route;
    if (!route)return;
    line(pen,[route.from,...(route.authored?route.legs.map(l=>l.to):[route.to])],xy,'#bb551f',[8,5],3);
    disk(pen,xy(route.to),8,'#fff9ec');disk(pen,xy(route.to),6,'#bb551f');disk(pen,xy(route.to),2,'#fff9ec');
}
export function onlineTrail(canvas,data,xy,w,h) {
    canvas.hidden=!data.route && (!data.tracks || data.journey.stops.length<2);
    if(!canvas.hidden)drawJourney(drawing(canvas,w,h),data,xy);
}

// Group in screen pixels only. Keep the exact anchor of the highest priority
// pin (current location first), not an average position in map coordinates.
export function groupSites(pins) {
    const groups=[];
    const gap=pins.length>90?56:pins.length>38?36:19;
    for(const pin of pins) {
        let closest,limit=gap*gap;
        for(const g of groups) {
            const d=(g.at.x-pin.at.x)**2+(g.at.y-pin.at.y)**2;
            if(d<limit){closest=g;limit=d;}
        }
        if(closest)closest.members.push(pin.p);
        else groups.push({...pin,members:[pin.p]});
    }
    return groups;
}

export function markReport(el,model,point,members=[point]) {
    const mine=members.map(p=>findPin(model.pins,p,model.world)).find(Boolean);
    if(mine){
        el.dataset.personal=mine.id;
        el.title=(el.title||point.name)+' · ★ '+[mine.name,mine.access].filter(Boolean).join(' · ');
        el.setAttribute('aria-label',el.title);
    }
    if(!model.signals?.size)return;
    let signal,at;
    for(const site of members){
        const next=model.signals.get(site.name);
        if(next&&(!signal||next.score>signal.score)){signal=next;at=site;}
    }
    if(!signal)return;
    el.dataset.report=signal.icon;
    el.title=(el.title||point.name)+' · '+(members.length>1?at.name+' ':'')+'剧情'+signal.text;
    el.setAttribute('aria-label',el.title);
}

export function paperMap(host,pick) {
    const $=name=>host.querySelector(name);
    const root=$('.paper'), image=$('.paper img'), canvas=$('.paper canvas'), sites=$('.sites');
    const ctrl=new AbortController(), pointers=new Map();
    const listen=(element,name,action,options)=>element.addEventListener(name,action,{...options,signal:ctrl.signal});
    let data,preview,active=false, zoom=1, center={x:0.5,y:0.5},pan,pinch,frame;
    const half=()=>({x:host.clientWidth/2,y:host.clientHeight/2});
    function camera() {
        const {x,y}=half(), world=data.world;
        const base=Math.min((x*2-8)/world.width, (y*2-14)/world.height);
        const w=Math.max(1,world.width*base*zoom), h=Math.max(1,world.height*base*zoom);
        const xy=p=>({x:x+(p.x-center.x)*w,y:y+(p.y-center.y)*h});
        const inverse=(dx,dy)=>({x:center.x+(dx-x)/w,y:center.y+(dy-y)/h});
        return {w,h,xy,inverse};
    }
    function draw() {
        if (!active || !host.clientWidth || !host.clientHeight) return;
        const world=data.world, {x,y}=half(), {w,h,xy}=camera();
        const corner=xy({x:0,y:0});
        Object.assign(image.style,{left:corner.x+'px',top:corner.y+'px',width:w+'px',height:h+'px'});
        const pen=drawing(canvas,x*2,y*2);
        if (data.fog) {
            pen.fillStyle='#112f37e8';pen.fillRect(corner.x,corner.y,w,h);
            pen.globalCompositeOperation='destination-out';
            for(const p of data.journey.visited)disk(pen,xy(p),w*reach,'#000');
            pen.globalCompositeOperation='source-over';
        }
        const known=new Map(data.visible.map(p=>[p.id,p]));
        if(data.tracks) for (const r of world.routes) {
            if(known.has(r.from)&&known.has(r.to))line(pen,[known.get(r.from),known.get(r.to)],xy,'#86633599',[4,4],1.3);
        }
        drawJourney(pen,data,xy);
        sites.replaceChildren();
        const occupied=[],pins=[];
        function project(p,css,caption,order) {
            const exact=xy(p);
            if (exact.x<0||exact.y<0||exact.x>x*2||exact.y>y*2)return;
            const at={x:clamp(exact.x,15,x*2-15),y:clamp(exact.y,16,y*2-20)};
            if (at.y<212 && at.x>x*2-70) at.x=x*2-70;
            // Moving out from under the zoom controls can put a pin behind
            // the search box on narrow screens. Check the final x position.
            if (at.y<82 && at.x<Math.min(386,x*2-62)) at.y=82;
            if (at.x<112)at.y=Math.min(at.y,Math.max(82,y*2-45));
            pins.push({p,css,caption,order,exact,at});
        }
        function marker({p,css,caption,order,exact,at,members}) {
            if (at.x!==exact.x || at.y!==exact.y)line(pen,[exact,at],v=>v,'#2c6456',[],1);
            const btn=document.createElement('button');btn.type='button';btn.className='site '+css;
            btn.style.left=at.x+'px';btn.style.top=at.y+'px';
            const grouped=members.length>1,current=css.includes('current-site');
            const prominent=current||order;
            btn.title=grouped?(prominent?caption+' · ':'')+'查看此处 '+members.length+' 个地点':caption;
            btn.setAttribute('aria-label',btn.title);
            markReport(btn,data,p,members);
            const pin=document.createElement('b');btn.append(pin);
            if(grouped) {
                btn.classList.add('site-group');
                btn.dataset.count=String(members.length);
                if(prominent){
                    const more=document.createElement('i');more.textContent='+'+(members.length-1);btn.append(more);
                } else pin.textContent=members.length+'处';
            }
            if(order)pin.textContent=order;
            const width=Math.min(124,caption.length*13+18);
            if (caption && (current || ((prominent||(!grouped&&pins.length<=38))&&
                !occupied.some(b=>Math.abs(b.y-at.y)<33 && Math.abs(b.x-at.x)<(b.width+width)/2)))) {
                const name=document.createElement('span');name.textContent=caption;
                const controls=at.y<210?65:0;
                const placements=at.y>2*y-56?[-25,25]:[25,-25];
                for(const dy of placements){
                    const cy=at.y+dy;
                    if(cy<12||cy>2*y-12||(cy<72&&at.x<386))continue;
                    const cx=clamp(at.x,width/2+5,2*x-width/2-5-controls);
                    if(groups.some(g=>g.at!==at&&Math.abs(g.at.x-cx)<width/2+15&&Math.abs(g.at.y-cy)<25))continue;
                    name.style.left='calc(50% + '+(cx-at.x)+'px)';
                    if(dy<0)name.className='above';
                    btn.append(name);
                    occupied.push({...at,width});
                    break;
                }
            }
            btn.onclick=()=>pick(p,grouped?members.map(m=>m.id):null);sites.append(btn);
        }
        const visited=new Set(data.journey.visited.map(p=>p.id));
        if(data.point)project(data.point,'current-site',data.point.name||'当前位置');
        const selected=new Map(data.selected.map((p,i)=>[p.id,i+1]));
        const other=data.visible.filter(p=>p.id!==data.point?.id)
            .sort((a,b)=>(selected.get(a.id)??99)-(selected.get(b.id)??99));
        for (const p of other) project(p,(visited.has(p.id)?'visited ':'')+(selected.has(p.id)?'suggested':''),p.name,selected.get(p.id));
        for(const t of data.pins||[]){
            if(t.point.id||findPin([t],data.point,world))continue;
            project({...asChoice(t),id:'#'+t.id},'personal-site',t.name);
        }
        const groups=groupSites(pins);
        for(const group of groups)marker(group);
        if (preview) {
            const pos=xy(preview);
            const target=document.createElement('i');target.className='target';
            target.style.left=pos.x+'px';target.style.top=pos.y+'px';sites.append(target);
        }
        const length=Math.min(w*0.1,84);
        const fraction=length/w;
        $('.scale').style.width=length+'px';
        $('.scale').textContent=world.widthKm ? meters(Math.round(world.widthKm*1000*fraction)):'图宽'+ +(fraction*100).toFixed(1)+'%';
        $('.plus').disabled=zoom>=20;$('.minus').disabled=zoom<=1;
        $('.center').title='回到当前位置';
    }
    function zoomAt(next,dx=half().x,dy=half().y) {
        const before=camera().inverse(dx,dy);
        zoom=clamp(next,1,20);
        const after=camera().inverse(dx,dy);
        center={x:clamp(center.x+before.x-after.x,0,1),y:clamp(center.y+before.y-after.y,0,1)};
        if(zoom===1)center={x:0.5,y:0.5};
        draw();
    }
    const excluded=e=>e.target.closest('button,a,.search,.confirm,.results,.pin-report');
    function span() {
        const [a,b]=pointers.values();
        return Math.max(1,Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY));
    }
    listen(host,'pointerdown',e=>{
        if(!active||e.button!==0||excluded(e))return;
        host.setPointerCapture(e.pointerId);pointers.set(e.pointerId,e);
        if(pointers.size>1){pinch={span:span(),zoom};pan=null;}
        else pan={clientX:e.clientX,clientY:e.clientY,center};
    });
    listen(host,'pointermove',e=>{
        if(!active||!pointers.has(e.pointerId))return;
        pointers.set(e.pointerId,e);
        if(pinch&&pointers.size===2){zoomAt(pinch.zoom*span()/pinch.span);return;}
        if(!pan)return;
        const dx=e.clientX-pan.clientX,dy=e.clientY-pan.clientY;
        if(Math.hypot(dx,dy)>5)pan.moved=true;
        if(!pan.moved)return;
        const {w,h}=camera();
        center={x:clamp(pan.center.x-dx/w,0,1),y:clamp(pan.center.y-dy/h,0,1)};
        if(!frame)frame=requestAnimationFrame(()=>{frame=null;draw();});
    });
    function release(e) {
        if(!pointers.delete(e.pointerId))return;
        if(active && pan && !pan.moved && e.type==='pointerup') {
            const rect=host.getBoundingClientRect();
            const p=camera().inverse(e.clientX-rect.left,e.clientY-rect.top);
            if (p.x>=0 && p.x<=1 && p.y>=0 && p.y<=1) pick(p);
        }
        pan=pinch=null;
    }
    listen(host,'pointerup',release);listen(host,'pointercancel',release);
    listen(host,'wheel',e=>{
        if (!active||(excluded(e)&&!e.target.closest('.site'))) return;
        e.preventDefault();const rect=host.getBoundingClientRect();
        zoomAt(zoom*(e.deltaY<0?1.22:1/1.22),e.clientX-rect.left,e.clientY-rect.top);
    },{passive:false});
    listen($('.plus'),'click',()=>{if(active)zoomAt(zoom*1.5);});
    listen($('.minus'),'click',()=>{if(active)zoomAt(zoom/1.5);});
    listen($('.center'),'click',()=>{if(active&&data.point){center=data.point;draw();}});
    function fit() { zoom=1;center={x:0.5,y:0.5};draw(); }
    listen($('.world-fit'),'click',fit);
    const resize=new ResizeObserver(draw);resize.observe(host);
    function reset() {
        active=false;root.hidden=true;pointers.clear();pan=pinch=null;
        image.removeAttribute('src');sites.replaceChildren();
        data=preview=null;cancelAnimationFrame(frame);frame=null;
    }
    return {
        update(model,draft,show) {
            if(!show){if(active)reset();return;}
            const changed=!active||data.worldId!==model.worldId||data.chatKey!==model.chatKey;
            const newRoute=model.route&&!data?.route;
            if(changed || newRoute) {zoom=1;center={x:0.5,y:0.5};}
            if (changed || data?.world.image!==model.world.image)image.src=model.world.image;
            if (zoom>1 && draft && draft!==preview) center=draft;
            else if (zoom>1 && model.point && model.point.id!==data?.point?.id)center=model.point;
            active=true;data=model;preview=draft;root.hidden=false;
            host.dataset.theme='paper';
            draw();
        },
        close(){reset();ctrl.abort();resize.disconnect();},
    };
}
