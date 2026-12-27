import { clamp, MAX_LAT, pointName, meters } from './geo.js';
import { satelliteView } from './google.js';
import { vectorSurface } from './layers.js';
import { asChoice, findPin } from './pins.js';
import { markReport, onlineTrail, paperMap } from './world-view.js';

const wrap = (n, width) => (n % width + width) % width;
const size = zoom => 256 * 2 ** zoom;
export function project({lat, lon}, zoom) {
    const width = size(zoom);
    return { x: (lon + 180) / 360 * width, y: (1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * width };
}
export function unproject(x, y, zoom) {
    const width = size(zoom);
    return { lon: wrap(x / width, 1) * 360 - 180,
        lat: clamp(Math.atan(Math.sinh(Math.PI * (1 - 2 * clamp(y / width, 0, 1)))) * 180 / Math.PI, -MAX_LAT, MAX_LAT) };
}

export function mapView(host, pick, options, onMode) {
    const $ = name => host.querySelector(name);
    const paper=paperMap(host,pick), track=$('.online-track');
    const tiles = $('.tiles'), overlay = $('.marks'), warning = $('.tile-error');
    let zoom = 2, center = {lat: 27, lon: 95}, model, draft, fit = true, lastPoint, inert = true;
    let pan, wheelAt = 0, pinch = null;
    const pointers = new Map();
    const controller = new AbortController();
    let failed=false, sourceKey, frame;
    const note=$('.basemap-note');
    const satellite=satelliteView(host,options.google,unproject);
    const surface=vectorSurface($('.vector'),phase=>{
        if (options.base==='google')return;
        if (phase==='fallback') {
            failed=true;
            draw();
        }
        note.hidden=phase==='ready';
        note.textContent=phase==='loading'?'正在绘制高清地图…':
            options.base==='hybrid'?'标注不可用 · 重试':'已切换到经典地图 · 重试';
        note.disabled=phase==='loading';
    });
    const listen = (el, event, fn, options) => el.addEventListener(event, fn, { ...options, signal: controller.signal });
    const half = () => ({ x: host.clientWidth / 2, y: host.clientHeight / 2 });
    const scale = lat => 40075016.7 * Math.cos(lat * Math.PI / 180) / size(zoom);
    function paintTiles(left, top, width, height, custom) {
        const used = new Set(), count = 2 ** zoom;
        for (let x = Math.floor(left / 256); x < (left + width) / 256; x++) {
            for (let y = Math.max(0, Math.floor(top / 256)); y < Math.min(count, (top + height) / 256); y++) {
                const id = 't' + zoom + '_' + x + '_' + y;
                let img = tiles.querySelector('[data-tile="' + id + '"]');
                if (!img) {
                    img = new Image(256, 256);
                    img.referrerPolicy = custom ? 'no-referrer' : 'origin';
                    img.alt = '';
                    img.draggable = false;
                    img.dataset.tile = id;
                    img.onerror = () => {
                        if (img.parentElement !== tiles) return;
                        img.style.visibility = 'hidden';
                        warning.hidden = false;
                    };
                    img.src = custom ? custom.template.replaceAll('{z}',zoom).replaceAll('{x}',wrap(x,count)).replaceAll('{y}',y)
                        : 'https://tile.openstreetmap.org/' + zoom + '/' + wrap(x, count) + '/' + y + '.png';
                    tiles.append(img);
                }
                img.style.transform = 'translate(' + (x * 256 - left) + 'px,' + (y * 256 - top) + 'px)';
                used.add(img);
            }
        }
        for (const img of Array.from(tiles.children)) if (!used.has(img)) img.remove();
        warning.hidden = !Array.from(used).some(img => img.style.visibility === 'hidden');
    }
    function draw() {
        const { x: w, y: h } = half();
        if (inert || !w || !h) return;
        if (fit && model.point) {
            const pixel = model.radius / Math.max(55, Math.min(w, h) * 0.82);
            zoom = clamp(Math.floor(Math.log2(40075016.7 * Math.cos(center.lat * Math.PI / 180) / (256 * pixel))), 2, 19);
            fit = false;
        }
        const c = project(center, zoom);
        const left = Math.round(c.x - w), top = Math.round(c.y - h);
        const mode=options.base;
        const custom=options.sources[mode==='hybrid'?'satellite':mode];
        const google=mode==='google'&&options.google.active;
        if(!google)satellite.stop();
        $('.point-credit').hidden=!google;
        const vector=!google&&!failed && (!custom || mode==='hybrid') && mode!=='classic';
        const bitmap=custom || !vector;
        const credit=$('.custom-credit');
        credit.hidden=!custom;
        credit.textContent=custom?.credit||'';
        $('.vector-credit').hidden=!vector;
        $('.osm-credit').hidden=!!custom&&!vector;
        $('.vector').hidden=!vector;
        const theme=google?'google':vector?mode:custom?mode:'classic';
        const updateControls=host.dataset.theme!==theme;
        host.dataset.theme=theme;
        if (sourceKey!==custom) { tiles.replaceChildren(); sourceKey=custom; }
        if(google){
            warning.hidden=true;
            satellite.update({left,top,zoom,width:w*2,height:h*2});
        }else if (bitmap) paintTiles(left,top,2*w,2*h,custom);
        else { tiles.replaceChildren(); warning.hidden=true; }
        if (vector) surface.update(mode,options.layers,{center,zoom,w,h});
        if(updateControls) onMode(theme);
        overlay.replaceChildren();
        function mark(p, css, text = '') {
            const pos = project(p, zoom), sizeX = size(zoom);
            const el = document.createElement(css === 'dot'||css==='pin-dot' ? 'button' : 'div');
            el.className = css;
            el.style.left = (w + wrap(pos.x - c.x + sizeX / 2, sizeX) - sizeX / 2) + 'px';
            el.style.top = (pos.y - top) + 'px';
            el.textContent = text;
            overlay.append(el);
            return el;
        }
        onlineTrail(track,model,p=>{
            const pos=project(p,zoom);
            return {x:w+wrap(pos.x-c.x+size(zoom)/2,size(zoom))-size(zoom)/2,y:pos.y-top};
        },w*2,h*2);
        const p = model.point;
        if (p) {
            const radius = model.radius / scale(p.lat);
            if (options.layers.radius && radius < 6000) {
                const ring = mark(p, 'radius');
                ring.style.width = ring.style.height = 2 * radius + 'px';
            }
            // Lay out numbered callouts around crowded stations without changing their coordinates.
            const origin = project(p, zoom);
            const occupied = [{ x:origin.x-left, y:origin.y-top }];
            if (options.layers.dots) model.selected.forEach((place, i) => {
                const dot = mark(place, 'dot', String(i + 1));
                const x = parseFloat(dot.style.left), y = parseFloat(dot.style.top);
                if (x < 0 || y < 0 || x > 2*w || y > 2*h) { dot.remove(); return; }
                const heading = Math.atan2(y - occupied[0].y, x - occupied[0].x);
                let bx = x, by = y;
                seek: for (const length of [0, 38, 68, 98, 128]) {
                    for (let j = 0; j < 16; j++) {
                        const angle = heading + (j % 2 ? 1 : -1) * Math.ceil(j / 2) * Math.PI / 8;
                        const nx = x + length * Math.cos(angle), ny = y + length * Math.sin(angle);
                        if (nx < 17 || ny < 18 || nx > 2*w - 17 || ny > 2*h - 29) continue;
                        if (ny < 84 && nx < Math.min(383,2*w-58)) continue;
                        if (ny < 204 && nx > 2*w-70) continue;
                        if (occupied.every(q => Math.hypot(nx-q.x,ny-q.y) > 34)) {
                            bx = nx; by = ny;
                            break seek;
                        }
                    }
                }
                occupied.push({ x:bx,y:by });
                if (bx !== x || by !== y) {
                    const leader = mark(place,'leader');
                    leader.style.width = Math.hypot(by-y,bx-x) + 'px';
                    leader.style.transform = 'rotate(' + Math.atan2(by-y,bx-x) + 'rad)';
                    dot.style.left = bx + 'px';
                    dot.style.top = by + 'px';
                }
                dot.title = place.name + ' · ' + meters(place.distance);
                dot.setAttribute('aria-label', dot.title);
                markReport(dot,model,place);
                dot.onclick = () => pick(place);
            });
            if (options.layers.player) {
                const here=mark(p,'here');here.title=p.name;
                markReport(here,model,p);
            }
        }
        if(options.layers.dots)for(const t of model.pins||[]){
            if(findPin([t],p,null)||model.selected.some(q=>findPin([t],q,null)))continue;
            const el=mark(t.point,'pin-dot','★');
            const x=parseFloat(el.style.left),y=parseFloat(el.style.top);
            if(x<0||y<0||x>w*2||y>h*2){el.remove();continue}
            el.title=[t.name,t.access].filter(Boolean).join(' · ');
            el.type='button';el.setAttribute('aria-label',el.title);
            el.onclick=()=>pick(asChoice(t));
        }
        if (draft) mark(draft, 'target');
        const step = 10 ** Math.floor(Math.log10(scale(center.lat) * 86));
        const length = [5,2,1].find(n => n * step < scale(center.lat) * 90) * step;
        $('.scale').style.width = length / scale(center.lat) + 'px';
        $('.scale').textContent = meters(Math.round(length));
        $('.center').title = '视图中心 ' + pointName(center);
        $('.plus').disabled = zoom === 19;
        $('.minus').disabled = zoom === 2;
    }

    function changeZoom(delta, dx = 0, dy = 0) {
        if (inert) return;
        const before = project(center, zoom);
        const anchor = unproject(before.x + dx, before.y + dy, zoom);
        zoom = clamp(zoom + delta, 2, 19);
        const target = project(anchor, zoom);
        center = unproject(target.x - dx, target.y - dy, zoom);
        fit = false;
        draw();
    }
    const distance = () => {
        const [a,b] = pointers.values();
        return Math.hypot(a.clientX-b.clientX, a.clientY-b.clientY);
    };
    listen(host,'pointerdown', e => {
        if (inert || e.button !== 0 || e.target.closest('button,a,.search,.confirm,.results,.notice')) return;
        host.setPointerCapture(e.pointerId);
        pointers.set(e.pointerId, e);
        if (pointers.size >= 2) {
            pinch = { distance: Math.max(1, distance()), zoom };
            pan = null;
        } else pan = { x:e.clientX, y:e.clientY, origin:project(center,zoom), moved:false };
    });
    listen(host,'pointermove', e => {
        if (inert || !pointers.has(e.pointerId)) return;
        pointers.set(e.pointerId, e);
        if (pinch && pointers.size === 2) {
            const target = clamp(Math.round(pinch.zoom + Math.log2(Math.max(1,distance()) / pinch.distance)), 2, 19);
            if (target !== zoom) changeZoom(target - zoom);
            return;
        }
        if (!pan) return;
        const dx = e.clientX - pan.x, dy = e.clientY - pan.y;
        if (Math.hypot(dx,dy) > 5) pan.moved = true;
        if (pan.moved) {
            center = unproject(pan.origin.x - dx, pan.origin.y - dy, zoom);
            if (!frame) frame=requestAnimationFrame(()=>{frame=null;draw();});
        }
    });
    function release(e) {
        if (!pointers.delete(e.pointerId)) return;
        if (!inert && pan && !pan.moved && e.type === 'pointerup') {
            const box = host.getBoundingClientRect(), c = project(center,zoom);
            pick(unproject(c.x + e.clientX - box.left - half().x, c.y + e.clientY - box.top - half().y, zoom));
        }
        pan = pinch = null;
    }
    listen(host,'pointerup',release);
    listen(host,'pointercancel',release);
    listen(host,'wheel', e => {
        if (inert || e.target.closest('.results,.confirm,.search')) return;
        e.preventDefault();
        if (performance.now() - wheelAt < 120) return;
        wheelAt = performance.now();
        const box = host.getBoundingClientRect();
        changeZoom(e.deltaY < 0 ? 1 : -1, e.clientX - box.left - half().x, e.clientY - box.top - half().y);
    },{ passive:false });
    listen($('.plus'),'click',() => changeZoom(1));
    listen($('.minus'),'click',() => changeZoom(-1));
    listen($('.center'),'click',() => {
        if (!inert && model?.point) { center = model.point; fit = true; draw(); }
    });
    listen(warning,'click',() => { tiles.replaceChildren(); draw(); });
    listen(note,'click',()=>{satellite.stop();failed=false;draw();});
    const resize = new ResizeObserver(draw);
    resize.observe(host);
    return {
        update(data, preview, open) {
            const wasActive=!inert;
            inert = !open || !data.enabled || data.local;
            $('.world-fit').hidden=!data.local;
            $('.layer-toggle').hidden=data.local;
            $('.credit').hidden=data.local;
            if (inert) {
                satellite.stop();
                if(wasActive)surface.stop();
                track.hidden=true;
                warning.hidden=true;
                failed=false;
                note.hidden=true;
                tiles.replaceChildren();
                overlay.replaceChildren();
                pointers.clear();
                pan = pinch = null;
                if (!data.enabled || data.local) lastPoint = null;
                if (data.local) {
                    $('.vector').hidden=true;
                    model=draft=null;
                }
                paper.update(data,preview,Boolean(open && data.enabled && data.world));

                return;
            }
            paper.update(data,preview,false);
            if(!model) {center=data.point??{lat:27,lon:95};zoom=2;fit=true;}
            if (data.point?.lat !== lastPoint?.lat || data.point?.lon !== lastPoint?.lon || data.radius !== model?.radius) {
                center = data.point ?? {lat:27, lon:95};
                if (!data.point) zoom = 2;
                fit = true;
                lastPoint = data.point;
            }
            if(data.route && (!model?.route || data.route.to.lat!==model.route.to.lat || data.route.to.lon!==model.route.to.lon)) {
                const {x:w,y:h}=half(), a=project(data.route.from,2), b=project(data.route.to,2);
                const dx=wrap(b.x-a.x+512,1024)-512;
                const factor=Math.min(w*1.3/Math.max(0.0001,Math.abs(dx)),h*1.1/Math.max(0.0001,Math.abs(a.y-b.y)));
                zoom=clamp(2+Math.floor(Math.log2(factor)),2,18);
                center=unproject(a.x+dx/2,(a.y+b.y)/2,2);
                fit=false;
            }
            if (preview && preview !== draft) {
                center = preview;
                zoom = Math.max(zoom, 15);
                fit = false;
            }
            draft = preview;
            model = data;
            draw();
        },
        changeStyle(reset) {
            if(reset) {satellite.stop();surface.stop();failed=false;note.hidden=true;tiles.replaceChildren();}
            draw();
        },
        close() { satellite.stop();paper.close();inert = true; cancelAnimationFrame(frame); controller.abort(); resize.disconnect(); surface.stop(); tiles.replaceChildren(); },
    };
}
