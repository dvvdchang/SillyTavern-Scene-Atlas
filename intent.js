// The current player's request chooses useful evidence. This module only
// ranks existing points. It cannot select a current location or create a site.
export function playerLine(story) {
    const s=typeof story==='string'?story:story?.findLast?.(m=>m.is_user&&!m.is_system)?.mes;
    return String(s??'').normalize('NFKC').trim().slice(-1800);
}
export const goals={
    过河:{range:3000,ask:/过河|渡河|过江|渡江|过桥|跨(?:过)?[江河]|[江河]对(?:岸|面)|到对岸|过到对面|去对岸|往对岸|渡口|乘船|坐船/,
        match:/桥|渡口|渡头|码头|船埠|渡$|栈桥|bridge|ferry|pier/i,tags:['man_made:bridge','amenity:ferry_terminal','route:ferry','man_made:pier','public_transport:station']},
    避雨:{range:1000,ask:/避雨|躲雨|遮雨|避风|挡雨|避雪|晾干|避寒|躲一躲|雨淋|不淋雨|能坐下晾/,
        match:/长廊|茶[馆楼室]|棚|候船厅|候车室|驿站|客栈|旅馆|书[店馆]|商场|商店|咖啡|餐厅|庙|车站|shelter|cafe|library|hotel|restaurant/i,
        tags:['amenity:shelter','amenity:cafe','amenity:library','tourism:hotel','amenity:restaurant']},
    临水:{range:3000,ask:/看(?:见|清|到)?[^，。！？,.!?]{0,7}(?:江面|河面|湖面|船)|留意来船|观察水面|水边|岸边|江畔|临水|靠水|靠近(?:江|河|湖|码头)|等船|河岸|沿江/,
        match:/渡口|渡头|码头|水岸|水边|船埠|渡$|滨江|滨河|江滩|湖滨|岸边|ferry|pier|river|lake|waterfront/i,tags:['amenity:ferry_terminal','man_made:pier','waterway','natural:water']},
    人群:{range:3000,ask:/打听消息|打探消息|人多|集市|赶集|人群|问路|热闹的地方|摆摊/,
        match:/集市|菜市|市场|集$|广场|车站|客栈|茶[楼馆]|商场|marketplace|square|station|mall/i,tags:['amenity:marketplace','place:square','shop:mall','railway:station']},
    住宿:{range:3000,ask:/旅[馆店]|客栈|住宿|过夜|落脚|借宿|投宿|歇脚|住店|宾馆|民宿|住一晚|睡一晚|酒店/,
        match:/住宿|客栈|旅[馆店]|驿站|驿$|酒店|宾馆|民宿|公寓|hotel|hostel|guest_house|motel/i,tags:['tourism:hotel','tourism:hostel','tourism:guest_house','tourism:motel']},
    餐饮:{range:1000,ask:/吃饭|饿了|吃点|吃面|用餐|餐[厅馆]|饭店|吃东西|吃早|吃晚|找饭|午饭|晚饭|早饭/,
        match:/饭店|餐[厅馆饮]|面[摊馆店]|食堂|酒楼|restaurant|fast_food|food_court/i,tags:['amenity:restaurant','amenity:fast_food','amenity:food_court']},
    咖啡:{range:1000,ask:/咖啡/,match:/咖啡|cafe|coffee/i,tags:['amenity:cafe','shop:coffee']},
    药房:{range:3000,ask:/买药|药店|药房|药局|配药|抓药|药铺/,match:/药[店房局铺]|pharmacy/i,tags:['amenity:pharmacy','shop:chemist']},
    医疗:{range:10000,ask:/医院|诊所|大夫|就医|急诊|送医|看病/,match:/医院|诊所|医馆|卫生院|急救|hospital|clinic|doctors/i,tags:['amenity:hospital','amenity:clinic','amenity:doctors']},
    登高:{range:3000,ask:/爬山|登山|爬高|翻山|登高|上山|上坡|山路|山顶|山峰|海拔|高差|登顶|高地/,match:/峰|山顶|山路|山$|隘口|山岭|岭$|山道|步道|登山|trailhead|peak|saddle/i,tags:['natural:peak','natural:saddle','highway:trailhead']},
    轨道:{range:10000,ask:/火车站|地铁站|高铁站|赶火车|乘火车|坐地铁|坐高铁|铁道|铁路/,match:/车站|火车|高铁|地铁|铁路|station|subway|halt/i,tags:['railway:station','railway:halt','railway:subway_entrance']},
    航空:{range:30000,ask:/机场|航站楼|赶飞机|搭飞机|坐飞机/,match:/机场|航站楼|aerodrome|terminal/i,tags:['aeroway:aerodrome','aeroway:terminal']},
    离城:{range:30000,ask:/出城|离开(?:这座)?城|驶离市区|进高速|上高速|高速入口|开车离开|城外|出市区/,
        match:/城门|关口|收费站|互通|高速|国道|主干道|出口|大道|motorway|toll_booth|junction/i,tags:['highway:motorway_junction','barrier:toll_booth','historic:city_gate']},
    补给:{range:3000,ask:/补给|补货|采购|便利店|超市|买东西|买水|买粮/,match:/商店|商场|超市|便利店|杂货|粮[店行]|市集|市场|supermarket|convenience|marketplace/i,tags:['shop:supermarket','shop:convenience','amenity:marketplace']},
    绿地:{range:1000,ask:/公园|树林|林地|绿地|植物园|草坪|花园/,match:/公园|园林|树林|森林|绿地|草坪|花园|park|forest|garden/i,tags:['leisure:park','leisure:garden','landuse:forest']},
};
const neg=/(?:而不是|不是|用不着|不准|不用|不要|不必|别|不想|并不|没打算|无需|不打算|不|不再)(?:去|再|想|喝|吃|住|找|考虑|绕|坐|需要|路过|打算|打听|那家|那座){0,4}$/;
const done=/(?:已经|刚刚|刚|早就|才|上次|昨天|以前|听说|想起|回忆起)[^。,.!?;]{0,9}$/;
const continuing=/^(?:那|就|嗯|再|要|去|换|看看|带我去|不如|选|我选|我去|还有|有没有|带路|就去|走去|挑|我们去|我走进).{0,7}(?:第[一二三四五六七八九十\d]+|这家|那家|那里|那边|刚才|之前|另一个|另一家|一家|带路|近一点|远一点|继续找|别的|最近的)/;
export const followup=text=>continuing.test(text)||/^[好行嗯]?[，, ]?(?:接着找|继续找|带我去|就去那儿)[。.！!]*$/.test(text);
export function turnText(story){
    const text=playerLine(story);
    if(!followup(text)||typeof story==='string')return text;
    const prior=story?.filter(m=>m.is_user&&!m.is_system).at(-2)?.mes;
    return prior?String(prior).slice(-220)+'。'+text:text;
}
export function planFor(story) {
    const text=turnText(story);
    const wanted=[],denied=new Set();
    const clauses=text.split(/[，。,.!?;:\n]|但是|改为|改去|而是|不过|不如/).reverse();
    const decided=new Set();
    for(const clause of clauses){
        for(const [goal,{ask}] of Object.entries(goals)){
            if(decided.has(goal))continue;
            const hit=ask.exec(clause);
            if(!hit)continue;
            const before=clause.slice(0,hit.index),after=clause.slice(hit.index+hit[0].length);
            const qualifier=before.replace(/(?:第[一二三四五六七八九十\d]{1,2}|这|那)[家个座处间所条]$/u,'');
            if(neg.test(qualifier)||/^(?:就算了|算了|就不用了|不去了|不用找了)/.test(after)){
                denied.add(goal);decided.add(goal);continue;
            }
            if(/明天|后天|改天|下次|以后|将来|假如|如果/.test(before)&&
                !/多远|在哪|位置|方向|怎么|哪边|附近|还有|请问|问问|查查|推荐|帮我找|[?？]/.test(text))continue;
            if(done.test(before)||/^(?:完了|完毕|买完了|都买好了)/.test(after)||
                /(?:朋友|同伴|别人|他|她|他们|旅伴)(?:要|打算|已经|准备|说要|想|先|曾)?(?:去|赶去|自己去)?$/.test(qualifier)&&!/[我咱]/.test(before))continue;
            decided.add(goal);wanted.push(goal);
        }
    }
    const seeking=/想找|找个|找一[处座个家]|有没|去哪里|在哪|哪儿|能否|怎么|附近|周围|既能|合适|哪里|适合|什么地方|带我去|能够|方便|最好|有没有|可不可以|地方|去处/.test(text);
    const complex=seeking&&(!wanted.length||wanted.length>1||/又|还能|同时|顺便|方便|但|而且|也能|还要|最好|不想|不要/.test(text));
    const idle=!wanted.length&&!seeking&&/闲聊|聊天|谈谈|陪我说|继续聊|坐下来聊|坐着聊|说说话|聊聊|继续交谈/.test(text)&&!/过河|去往|动身|前往|抵达|到了/.test(text);
    const compare=/(?<!第)(?:两|二|三|几|[2-9])(?:家|处|个|座)|对比|比较|备选|另一家/.test(text);
    return {goals:wanted.slice(0,4),denied:[...denied],complex,idle,picks:[],compare};
}
export function matchesGoal(p,goal){
    if(goal==='过河')return isFerry(p)||isBridge(p)||p.type==='ferry_terminal';
    return [p.name,p.kind,p.type,...(p.aliases||[])].some(v=>v&&goals[goal]?.match?.test(v));
}
export function isRelevant(p,plan){
    return plan.goals.some(g=>matchesGoal(p,g))||plan.picks.includes(p.name);
}
export function priority(p,plan){
    if(plan.waters&&isBridge(p))return plan.verified?.includes(p.name)?20:-2;
    if(plan.pair?.includes(p.name))return 200-plan.pair.indexOf(p.name);
    if(plan.picks.includes(p.name))return 100-plan.picks.indexOf(p.name);
    let n=plan.waters&&isFerry(p)&&/轮渡|渡口|渡头/.test(p.name)?4:0;
    for(const goal of plan.goals)if(matchesGoal(p,goal))n+=goal==='避雨'?9:goal==='过河'||goal==='药房'?8:6;
    return n;
}
export const isBridge=p=>p?.type==='bridge'||/桥梁|[桥橋]$|\bbridge\b/i.test(p?.name||'')||p?.kind==='桥梁';
export const isFerry=p=>!isBridge(p)&&[p?.name,p?.kind,p?.type].some(s=>s&&/渡口|渡头|轮渡|渡$|码头|船埠|ferry|pier/i.test(s));
export const siteKey=p=>p.id||[p.lat,p.lon,p.name].join('|');
export const blockedFor=(p,plan)=>!!plan.closures?.has(siteKey(p));
export function orderedFor(places,plan,focus){
    if(!plan.goals.length&&!plan.picks.length)return [];
    const relevant=places.filter(p=>p!==focus&&isRelevant(p,plan));
    const sorted=relevant.filter(p=>!blockedFor(p,plan))
        .sort((a,b)=>priority(b,plan)-priority(a,plan)||(a.ratio??a.distance)-(b.ratio??b.distance));
    const leading=plan.pair?sorted.filter(p=>plan.pair.includes(p.name)).slice(0,2):sorted.slice(0,1);
    // Don't let several nearby bridges use up every crossing slot.
    if(plan.goals.includes('过河')) {
        for(const match of [isFerry,isBridge]){
            if(focus&&match(focus)&&!blockedFor(focus,plan))continue;
            const option=sorted.find(match);
            if(option&&!leading.includes(option))leading.push(option);
        }
    }
    for(const g of plan.goals){
        if((focus&&matchesGoal(focus,g))||leading.some(o=>matchesGoal(o,g)))continue;
        const option=sorted.find(p=>matchesGoal(p,g));
        if(option)leading.push(option);
    }
    const obstacles=relevant.filter(p=>blockedFor(p,plan)).sort((a,b)=>(a.ratio??a.distance)-(b.ratio??b.distance));
    return [...new Set([...leading,...sorted,...obstacles])];
}
export function neededRange(plan,local,base,cap){
    if(!plan||cap<=base)return base;
    const viable=local.filter(p=>!blockedFor(p,plan));
    const missing=plan.goals.filter(g=>!viable.some(p=>matchesGoal(p,g))||
        plan.compare&&plan.goals.length===1&&new Set(viable.filter(p=>matchesGoal(p,g)).map(p=>p.name)).size<2||
        g==='过河'&&(!viable.some(isFerry)||!viable.some(isBridge)));
    const range=Math.min(cap,Math.max(base,...missing.map(g=>goals[g]?.range||0)));
    return range>base?range:base;
}
export function surveyTags(plan) {
    return [...new Set(plan.goals.flatMap(key=>goals[key]?.tags||[]))].slice(0,16);
}
