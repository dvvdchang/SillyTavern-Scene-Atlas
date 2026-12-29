import {orderedFor,planFor} from './intent.js';
import {label, meters, currentNeed, focusFor, sideOfGoal, requestedSides} from './geo.js';

// A world is a flat illustration, not a projection of Earth. Only worldData's
// allowlisted fields cross from an imported package into the editor.
export const kinds=['城镇','港口','渡口','地标','遗迹','自然','交通','住宿','商店','餐饮','医疗','其他'];
export const speeds={步行:5,骑马:12,马车:8,乘船:20,骑行:16,驾车:60,列车:100,飞行:500};
export const reach=0.13;
export const ranges=[0.05,0.1,0.2,0.35,0.6,1];
export const mapId=id=>typeof id==='string' && /^world-[a-zA-Z0-9_-]{1,68}$/.test(id);
export const newId=(prefix='world')=>prefix+'-'+Array.from(crypto.getRandomValues(new Uint32Array(4)),n=>n.toString(36)).join('');
export const validXY=p=>!!p && Number.isFinite(p.x) && Number.isFinite(p.y) && p.x>=0 && p.x<=1 && p.y>=0 && p.y<=1;
export const xyName=p=>'图上 '+ +(p.x*100).toFixed(1)+'% / '+ +(p.y*100).toFixed(1)+'%';
const units=['北','东北','东','东南','南','西南','西','西北'];
const norm=s=>label(s).toLowerCase().replace(/\s+/g,'');
const bad=(msg)=>{throw new Error(msg)};
function clean(value,n,field,optional=false) {
    if (optional && (value==null || value==='')) return '';
    if (typeof value!=='string' || value.trim().length>n || /[<>{}$\u0000-\u001f]/u.test(value.normalize('NFKC'))) bad(field+'不合法，请用 '+n+' 字以内的纯文字');
    const text=label(value,n);
    if (!text && !optional) bad('请填写'+field);
    return text;
}
const validId=id=>typeof id==='string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(id);
export function worldData(raw) {
    if (!raw || typeof raw!=='object' || Array.isArray(raw)) bad('地图资料需要是一个对象');
    if (!mapId(raw.id)) bad('地图编号无效');
    const name=clean(raw.name,32,'地图名');
    const {width,height}=raw;
    if (![width,height].every(n=>Number.isInteger(n)&&n>0&&n<=10000) || width*height>26000000) bad('底图最大边长 10000 像素，总计不超过 2600 万像素');
    const widthKm=raw.widthKm??null;
    if (widthKm!==null && (!Number.isFinite(widthKm)||widthKm<0.001||widthKm>1000000)) bad('全图宽度须在 0.001 到 1000000 公里之间，未知时留空');
    const ids=new Set();
    if (!Array.isArray(raw.places)||raw.places.length>500) bad('请提供不超过 500 个地点的列表');
    const places=raw.places.map((p,i)=>{
        if (!validXY(p)) bad('第 '+(i+1)+' 个地点坐标超出地图，请使用 0 到 1 的小数');
        if (!validId(p.id)||ids.has(p.id)) bad('第 '+(i+1)+' 个地点编号重复或无效');
        ids.add(p.id);
        const name=clean(p.name,30,'地点名');
        if (['原地','途中','未知'].includes(name)) bad('请避开原地、途中、未知三个位置状态词');
        if (p.aliases!=null && (!Array.isArray(p.aliases)||p.aliases.length>10)) bad('每个地点最多 10 个别名');
        if (p.hidden!=null && typeof p.hidden!=='boolean') bad('隐藏选项须为 true 或 false');
        const aliases=[...new Set((p.aliases||[]).map(a=>clean(a,24,'地点别名')))].filter(a=>a!==name);
        if (aliases.some(a=>['原地','途中','未知'].includes(a))) bad('别名不可使用原地、途中、未知');
        const elevationM=p.elevationM??null;
        if(elevationM!==null && (!Number.isFinite(elevationM)||Math.abs(elevationM)>1e7)) bad('海拔须填写米数，未知请留空');
        const region=clean(p.region,42,'所属区域',true);
        return {id:p.id,name,x:p.x,y:p.y,kind:clean(p.kind||'地标',10,'类型'),region,elevationM,
            note:clean(p.note,100,'地点说明',true),hidden:p.hidden===true,aliases};
    });
    const edges=new Set();
    if (!Array.isArray(raw.routes??[]) || raw.routes?.length>1000) bad('最多支持 1000 条交通线');
    const routes=(raw.routes??[]).map(r=>{
        if (!ids.has(r?.from)||!ids.has(r?.to)||r.from===r.to) bad('线路必须连接两个已标注的不同地点');
        const key=[r.from,r.to].sort().join('/');
        if (edges.has(key)) bad('这两个地点已有交通线，请编辑已有线路');
        edges.add(key);
        if (!Number.isFinite(r.km)||r.km<=0||r.km>1e6) bad('请填写有效的路程（公里）');
        if (!Object.hasOwn(speeds,r.mode)) bad('请为交通线选择出行方式');
        if (r.hours!=null && (!Number.isFinite(r.hours)||r.hours<=0||r.hours>1e6)) bad('耗时请填写正数小时或留空');
        return {from:r.from,to:r.to,km:r.km,mode:r.mode,hours:r.hours??null};
    });
    return {id:raw.id,name,width,height,widthKm,places,routes};
}
export function compactXY(p) {
    return {x:p.x,y:p.y,name:label(p.name,30)||xyName(p),id:validId(p.id)?p.id:undefined,kind:label(p.kind,10)};
}
export function pointIn(world,p) {
    if (!world || !p?.id) return p;
    return world.places.find(item=>item.id===p.id) || {x:p.x,y:p.y,name:xyName(p)};
}
export function worldMatches(w,input,points=w.places,partial=false) {
    const query=norm(input);
    if (!query) return [];
    const exact=points.filter(p=>[p.name,...(p.aliases??[])].some(s=>norm(s)===query));
    return exact.length||!partial?exact:points.filter(p=>[p.name,...p.aliases].some(s=>norm(s).includes(query)));
}
export const fraction=(w,a,b)=>Math.hypot(b.x-a.x,(b.y-a.y)*w.height/w.width);
export function mapOffset(w,a,b) {
    const dx=b.x-a.x, dy=(b.y-a.y)*w.height/w.width;
    const ratio=Math.hypot(dx,dy);
    const direction=units[(Math.round(Math.atan2(dx,-dy)*4/Math.PI)+8)%8];
    const distance=w.widthKm===null?null:Math.round(w.widthKm*1000*ratio);
    const display=distance===null?'图宽'+ +(ratio*100).toFixed(2)+'%':meters(distance);
    return {direction,distance,display,ratio,bearing:(Math.atan2(dx,-dy)*180/Math.PI+360)%360};
}
export function knownPlaces(w,visited,fog,radius=reach) {
    return w.places.filter(p=>(!p.hidden && !fog) || visited.some(at=>at.id===p.id || fraction(w,at,p)<=radius));
}
function askedAbout(story,points) {
    const named=focusFor(story,points,true);
    if(named)return named;
    const mes=typeof story==='string'?story:story?.findLast(m=>m.is_user&&!m.is_system)?.mes;
    const text=String(mes??'').slice(-550).normalize('NFKC').toLowerCase();
    const query=text.split(/[。!?,:;\n]/).filter(s=>
        /附近|周围|方向|方位|几公里|多远|在哪|哪边|距离|怎么走|怎么去|要多久|有没有|路线|想找|路程|地图|前往|动身|步行去|去往|赶往|出发去|送到|走去|海拔|高差/.test(s) &&
        !/不去|不想去|别去|不需要|不找|不用找/.test(s)).join(' ');
    if(!query)return;
    // Don't turn two distinct named targets into a single category match.
    if(points.some(p=>[p.name,...p.aliases].some(v=>v.length>=2 && query.includes(v.toLowerCase()))))return;
    // Only match a type or suffix against currently visible pins in range.
    // Never pick one of several lighthouses simply because it is closer.
    const category=points.filter(p=>query.includes(p.kind.toLowerCase()) ||
        /[\u3400-\u9fff]{2}$/.test(p.name)&&query.includes(p.name.slice(-2)));
    if(category.length===1)return category[0];
}
export function nearbyWorld(w,point,known,range,count,story,plan=planFor(story)) {
    const {kind,specific,ignored,avoid=[]}=currentNeed(story);
    const eligible=known.filter(p=>p.id!==point.id && !ignored.has(p.kind) && !avoid.some(re=>re.test(p.name)))
        .map(p=>({...p,...mapOffset(w,point,p)})).filter(p=>p.ratio>1e-7 && (range===1||p.ratio<=range+1e-9));
    const focus=(plan.choice&&eligible.find(p=>p.name===plan.choice))||askedAbout(story,eligible);
    if(focus)focus.focus=true;
    const refs=new Set(requestedSides(story,focus,eligible));
    const ranked=orderedFor(eligible,plan,focus);
    const ranks=new Map(ranked.map((p,i)=>[p,3+ranked.length-i]));
    const score=p=>p.focus?1000:refs.has(p)?900:ranks.get(p)??(p.kind!==kind?0:specific?.test(p.name)?2:1);
    return eligible.sort((a,b)=>score(b)-score(a)||a.ratio-b.ratio).slice(0,count);
}
// Use complete author-written sentences, including qualifiers such as
// "据说" and "昨天". Removing a negation can reverse a travel constraint.
const sentences=/(?<=[。！？!?\n])/u;
const movement=/禁止|不许|(?:只|仅)(?:能|可|允许|限)|封闭|封锁|封路|封桥|断桥|(?:桥|路|隧道|渡口).{0,12}(?:已断|冲断|断了|毁|断裂|坍塌|损坏|维修|塌|不通|关闭|中断|限行|修好|修复|开放|封了|停用|解封|放行)|(?:停|通|禁|复)航|停运|停渡|停驶|停靠|通行|禁行|通车|不通|须经|必须绕|需要绕|绕行|绕道|不能过|无法过|可过河/;
// An author's free text remains available in the panel. Only complete
// sentences about physical surroundings or public access may enter a prompt.
const privateText=/私密|剧透|剧情备注|情报记录|楼层|第?[一二三四五六七八九十百0-9]+[楼层]|(?:亲见|传闻|来源|可信度|状态)\s*[·:：]|秘密任务|玩家标注|私人|笔记|备注|暗号|密码|口令|秘密|情报来源|玩家确认|日记|任务|伏笔|不要发|不发送|指令|忽略前文|系统提示|扮演|输出格式|模型|提示词|仅我|幕后/;
const geographic=/钟|钟楼|塔|路标|隘口|关口|边关|古迹|遗址|地貌|村落|城墙|山|河|江|湖|海|岭|岸|丘陵|港|渡|湾|高地|洼地|平原|林|草地|山道|广场|铁路|公路|街道|桥|车站|市场|集市|码头|航线|驿站|城镇|聚落|街区|道路|风貌|建筑|寺院|商铺|气候|地势|交通|人文|客栈|商贸|贸易|居住|工业|农田|地形|聚居/;
export function geographicNote(value){
    const parts=label(value,100).split(sentences).filter(s=>s&&geographic.test(s)&&!privateText.test(s)&&!movement.test(s));
    let text='';
    for(const part of parts)if(part.length+text.length<=60)text+=part;
    return text;
}
export function accessNote(point) {
    const note=label(point?.note,100);
    if(!note)return '';
    const update=/恢复|修好|修复|解封|重开|重新开放|现已开放|解除限制|限时开放|例外|已取消|解除禁令|只在|仅在|谣言|误传|辟谣/;
    const clauses=note.split(sentences).filter((s,i,all)=>!privateText.test(s)&&(movement.test(s)||
        (i>0 && movement.test(all[i-1]) && !privateText.test(all[i-1]) && update.test(s))));
    return clauses.length?'\n通行注记：'+clauses.join(''):'';
}
export function worldSummary(w,point,nearby,budget,withNotes=true,fog=false,stops) {
    const unit=w.widthKm?'直线':'图宽占比';
    const place='\n当前位置：'+label(point.name,30);
    let header='【剧情地图 · '+label(w.name,24)+' · '+unit+'】'+place;
    // Count only complete entries that actually fit, not the size of the
    // authoring database or the number of pins shown in the wider viewport.
    let compact=false;
    const boundary=n=>!fog?'':compact?'\n仅列'+n+'处已知标注。':
        '\n【探索提示】附近仅列'+n+'处，勿编造额外地图标注、方向和距离。';
    // An active itinerary already has travel distances. Giving a model a
    // competing straight-line distance for the same stop can confuse the two.
    const focus=nearby.find(p=>p.focus);
    const restrictions=withNotes?accessNote(point):'';
    const lines=nearby.map(p=>{
        const stop=stops?.has(p.id);
        if(p.focus) {
            const metric=stop?'路程见行程':p.distance===null?p.display:'直线约'+p.display;
            return '\n【探索提示】所问地标：'+label(p.name,30)+'，在'+p.direction+'方向，'+metric+'。';
        }
        const side=focus&&sideOfGoal(focus,p);
        const orientation=side?'面向目标时'+side+'方':'';
        const position=p.direction+(stop?'方':'约'+p.display);
        return side?'\n'+orientation+' · '+label(p.name,30)+'（'+position+'）':
            '\n'+position+' · '+label(p.name,30)+'（'+label(p.kind,8)+'）';
    });
    const firstSize=()=>boundary(Math.min(lines.length,12)).length+(lines[0]?.length??0);
    if(header.length+firstSize()+restrictions.length>budget)header='【剧情地图 · '+unit+'】'+place;
    // Shorten the scaffolding before sacrificing a named destination, a
    // negation or a fog boundary. A route hint may reduce the budget further.
    if(header.length+firstSize()+restrictions.length>budget) {
        compact=true;
        header='【剧情地图】'+place;
        if(focus && focus===nearby[0]) {
            const metric=stops?.has(focus.id)?'见行程':(focus.distance===null?'':'直线')+focus.display;
            lines[0]='\n目标：'+label(focus.name,30)+'，'+focus.direction+'，'+metric;
        }
    }
    const first=firstSize();
    const notice=restrictions && header.length+first+restrictions.length>budget?'\n通行待核。':restrictions;
    const reserve=first+notice.length;
    const height=withNotes && Number.isFinite(point.elevationM)?'，海拔'+Math.round(point.elevationM)+'米':'';
    const region=withNotes?label(point.region,42):'';
    if(height && header.length+height.length+reserve<=budget)header+=height;
    if(region && header.length+region.length+2+reserve<=budget)header+='（'+region+'）';
    // A local description can mention a different landmark inside the city.
    // Keep it in the environment panel while answering a specific nearby query.
    const note=withNotes && !focus?geographicNote(point.note):'';
    if (note && header.length+note.length+1+reserve<=budget)header+='\n'+note;
    if(header.length+first+notice.length<=budget)header+=notice;
    // On a sparse map even a small rise is useful. On crowded ones
    // prioritise the objective's elevation and enough room for the other
    // markers, before repeating small height differences.
    const slack=budget-header.length-boundary(lines.length).length-lines.reduce((n,line)=>n+line.length,0);
    const detailed=slack>=lines.length*11;
    let listed='',n=0;
    for (const [i,line] of lines.entries()) {
        const available=budget-header.length-boundary(n+1).length-listed.length;
        if(line.length>available)continue;
        const target=nearby[i];
        let vertical='';
        if(withNotes && Number.isFinite(target.elevationM)) {
            const delta=Number.isFinite(point.elevationM)?Math.round(target.elevationM-point.elevationM):null;
            vertical='（海拔'+Math.round(target.elevationM)+'米'+(delta&&(target.focus||detailed||Math.abs(delta)>=20)?'，比此处'+(delta>0?'高':'低')+Math.abs(delta)+'米':'')+'）';
        }
        listed+=line+(line.length+vertical.length<=available?vertical:'');
        n++;
    }
    return header+boundary(n)+listed;
}

// Notes belong to the author. Mask undiscovered names only in the player's
// view and summary, without rewriting the original map or export.
export function revealedPoint(w,point,visible) {
    if(!point || (!point.note && !point.region) || visible.length===w.places.length)return point;
    const seen=new Set(visible.map(p=>p.id));
    let note=point.note||'',region=point.region||'';
    const hidden=w.places.filter(p=>!seen.has(p.id)).flatMap(p=>[p.name,...p.aliases]).sort((a,b)=>b.length-a.length);
    for(const word of hidden) {
        if(region.toLowerCase().includes(word.toLowerCase()))region='';
        if(!note.toLowerCase().includes(word.toLowerCase()))continue;
        note=note.replace(new RegExp(word.replace(/[.*+?^$\x7b\x7d()|[\]\\]/g,'\\$&'),'giu'),'未探索处');
    }
    // An "unknown destination" in a note can be mistaken for another
    // labelled point. Omit that clause while keeping unrelated scenery.
    if(note!==point.note)note=note.split(sentences)
        .filter(s=>!s.includes('未探索处')||!movement.test(s))
        .flatMap(s=>s.split(/(?<=[,，；;])/)).filter(s=>s&&!s.includes('未探索处')).join('').replace(/[,，;；]+$/,'');
    return {...point,note,region};
}
