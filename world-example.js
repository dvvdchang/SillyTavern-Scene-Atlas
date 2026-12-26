// One fixed, hand-authored demonstration chart. No model or external assets.
import {newId, worldData} from './world.js';

const names=[
    ['port','潮生港',381,407,'港口','西接海岸小道，东有去白石渡的帆船。',['旧港','潮港']],
    ['ford','白石渡',500,327,'渡口','两片主岛间的中转渡口。'],
    ['ridge','雁回岭',310,210,'自然','北风越过鞍部，西侧松林茂密。'],
    ['wood','苔林村',188,350,'城镇','盛产松脂与草药。'],
    ['city','银帆城',686,288,'城镇','白帆塔是往来船只的路标。',['帆城']],
    ['light','长风灯塔',808,172,'地标','北端悬崖上的引航灯。'],
    ['bay','琥珀湾',778,450,'港口','内湾有躲避风暴的锚地。'],
    ['inn','行商驿',632,515,'住宿','往南是礁石密布的浅滩。'],
    ['ruins','沉钟遗址',534,550,'遗迹','退潮才会显露的旧钟楼。',[],true],
    ['hill','鹤丘',326,520,'自然','山顶可以望见整个海峡。'],
];
const routes=[
    ['port','ford','乘船',75,4],['ford','city','乘船',101,6],['port','wood','骑马',112],
    ['wood','ridge','步行',104],['city','light','骑马',96],['city','bay','马车',108],
    ['bay','inn','乘船',86],['inn','ruins','乘船',60],['port','hill','步行',73],
];

function illustration() {
    const sheet=document.createElement('canvas');sheet.width=2000;sheet.height=1400;
    const g=sheet.getContext('2d');g.scale(2,2);
    let seed=128;
    function rnd(){seed=(seed*16807)%2147483647;return seed/2147483647;}
    function path(d,fill,stroke,width=1) {
        const p=typeof d==='string'?new Path2D(d):d;
        if(fill){g.fillStyle=fill;g.fill(p);}
        if(stroke){g.strokeStyle=stroke;g.lineWidth=width;g.stroke(p);}
    }
    const sea=g.createLinearGradient(0,40,960,640);
    sea.addColorStop(0,'#386676');sea.addColorStop(.45,'#538e94');sea.addColorStop(1,'#295868');
    g.fillStyle=sea;g.fillRect(0,0,1000,700);
    g.lineCap='round';g.lineJoin='round';
    for(let i=0;i<1200;i++) {
        const x=rnd()*1000,y=rnd()*700;
        path('M'+x+' '+y+'q5 2 10 0t10 0',null,'#d2eee734',rnd()*1.2);
    }
    const main='M101 281L88 245 123 243 144 205 135 191 156 154 212 168 246 127 264 132 293 101 316 112 365 96 354 115 394 140 420 180 402 197 442 220 429 256 454 283 406 281 397 299 372 307 366 333 380 364 404 370 394 395 373 414 392 446 365 474 351 482 356 518 340 552 302 563 274 537 258 554 230 510 194 511 194 464 138 441 156 408 136 381 98 383 81 356 108 329 92 313 113 304Z';
    const east='M569 232L582 197 613 185 631 148 662 154 684 120 727 129 769 99 811 116 828 155 852 146 867 186 896 197 877 242 895 260 885 289 906 321 891 368 862 354 858 391 836 416 842 450 794 443 776 469 745 474 715 451 688 450 665 416 641 402 653 379 636 356 617 333 635 306 605 304 610 279 588 262Z';
    const islands=[main,east,
        'M442 346L460 305 486 294 506 312 529 301 549 323 531 363 512 365 492 393 471 361Z',
        'M575 511L601 489 627 497 646 480 673 504 710 526 697 556 661 550 636 577 599 558Z',
        'M505 524L534 511 560 549 550 573 527 572 506 556Z',
        'M864 507L901 473 911 497 898 541 875 539Z',
        'M79 450L100 428 124 453 102 493 88 481Z',
        'M463 185L477 152 504 171 497 191 475 198Z',
        'M415 491L430 467 446 485 432 501Z','M737 567L752 549 764 560 760 578Z'];
    function shore(d) {
        const points=d.match(/\d+ \d+/g).map(s=>s.split(' ').map(Number));
        const p=new Path2D();
        function edge(a,b,size){
            const dx=b[0]-a[0],dy=b[1]-a[1];
            if(size<4) {p.lineTo(...b);return;}
            const v=(rnd()-.5)*.34;
            const m=[(a[0]+b[0])/2+dy*v,(a[1]+b[1])/2-dx*v];
            edge(a,m,size/2);edge(m,b,size/2);
        }
        p.moveTo(...points[0]);
        points.forEach((a,i)=>edge(a,points[(i+1)%points.length],48));
        p.closePath();return p;
    }
    const coast=islands.map(shore);
    for(const [width,color] of [[36,'#8bb8a54a'],[22,'#a0cead50'],[9,'#cbdbc18f'],[4,'#f1edd3']]) {
        for(const p of coast)path(p,null,color,width);
    }
    for (const p of coast) {
        path(p,'#e7d2a0','#715b3a',1.5);
        g.save();g.clip(p);
        for(let j=0;j<75;j++){
            const x=rnd()*1000,y=rnd()*700,r=70+rnd()*120;
            const t=g.createRadialGradient(x,y,0,x,y,r);
            t.addColorStop(0,j%2?'#42775e99':'#e7c17983');t.addColorStop(1,'#b7bc7700');
            g.fillStyle=t;g.fillRect(x-r,y-r,r*2,r*2);
        }
        path(p,null,'#fff2bb77',16);g.restore();
    }
    for(const d of ['M284 161Q322 209 273 252T288 337 Q328 366 383 388','M208 329Q293 291 286 337','M797 207Q735 232 750 292T710 359 Q702 392 735 463','M748 299Q696 260 605 296']){
        path(d,null,'#e9ddae',6);path(d,null,'#4a8690',3.3);
    }
    function peak(x,y,h){
        g.save();g.translate(x,y);g.scale(h/40,h/40);
        path('M-31 0L-14 -19 -10 -18 0 -40 15 -14 19 -15 33 1 9 -3 0 0 -14 -5Z','#d1bd8d','#6f654e',1.3);
        path('M0 -40L-4 -20 2 -21 11 -4 33 1 19 -15 15 -14Z','#8e7957');
        path('M0 -40L-10 -18 -3 -26 3 -22 4 -28 10 -23Z','#fff5d4');
        for(let n=0;n<6;n++)path('M'+(3+n*2)+' '+(-17+n*2)+'l5 7',null,'#5b574b',.7);
        g.restore();
    }
    for(const [x,y,h] of [[190,225,22],[221,217,36],[248,205,50],[260,225,32],[291,223,34],[324,225,36],[343,247,32],[356,242,26],[668,202,28],[695,189,40],[715,209,32],[734,191,38],[814,313,43],[829,328,41],[795,341,38],[776,355,29],[307,508,31],[329,517,28]])peak(x,y,h);
    for (const [x,y,rx,ry] of [[173,303,48,39],[212,363,46,34],[249,432,64,35],[693,351,32,29],[814,247,45,39],[641,531,28,13]]){
        const forest=Array.from({length:75},()=>{
            const angle=rnd()*Math.PI*2,r=Math.sqrt(rnd());return [x+rx*r*Math.cos(angle),y+ry*r*Math.sin(angle)];
        }).sort((a,b)=>a[1]-b[1]);
        for(const [tx,ty] of forest){
            g.save();g.translate(tx,ty);
            path('M0 -10L-4 -2 -2 -2 -5 2 5 2 2 -2 4 -2Z',rnd()>.5?'#5e8059':'#79935c','#355748',.7);
            path('M0 -8V5',null,'#385844',.8);g.restore();
        }
    }
    for(let k=0;k<25000;k++){g.fillStyle=k%2?'#f1f1d125':'#20383317';g.fillRect(rnd()*1000,rnd()*700,1+rnd(),1+rnd());}
    for(let t=0;t<=1000;t+=100)path('M'+t+' 0V700M0 '+t+'H1000',null,'#f9f5d726',.8);
    g.textAlign='center';g.fillStyle='#4f593c';g.font='bold 21px "KaiTi",serif';
    g.fillText('西   岬',274,291);g.fillText('东  岸',790,390);
    g.fillStyle='#fbf0c9bb';g.font='23px "KaiTi",serif';g.fillText('望  潮  海  峡',505,443);
    g.save();g.translate(873,577);g.fillStyle='#faebbc';g.font='bold 19px Georgia';g.fillText('N',0,-73);
    for (const r of [43,61]){const p=new Path2D();p.arc(0,0,r,0,Math.PI*2);path(p,null,'#faebbc',1);}
    for(let n=0;n<8;n++){
        const h=n%2?41:68;
        path('M0 0L-7 -8 0 -'+h+' 7 -8Z','#213e40','#f3e0aa',1);
        path('M0 0L-7 -8 0 -'+h+'Z','#faebbc');g.rotate(Math.PI/4);
    }
    g.restore();
    g.strokeStyle='#e9dda197';g.lineWidth=2;g.strokeRect(11,11,978,678);
    g.font='bold 32px "KaiTi",serif';g.fillStyle='#f5e4b4';g.fillText('潮  汐  群  岛',175,609);
    path('M69 628H281M103 635H247',null,'#e6d79e',1);
    return sheet.toDataURL('image/webp',.93);
}

export function exampleWorld() {
    const data=worldData({id:newId(),name:'潮汐群岛',width:2000,height:1400,widthKm:480,
        places:names.map(([id,name,x,y,kind,note,aliases=[],hidden=false])=>({id,name,x:x/1000,y:y/700,kind,note,aliases,hidden})),
        routes:routes.map(([from,to,mode,km,hours])=>({from,to,mode,km,hours})),
    });
    return {...data,image:illustration()};
}
