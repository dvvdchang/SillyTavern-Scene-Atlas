export const MAX_LAT = 85.0511287;
export const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
export const valid = p => !!p && Number.isFinite(p.lat) && Math.abs(p.lat) <= MAX_LAT
    && Number.isFinite(p.lon) && Math.abs(p.lon) <= 180;

// Map labels are data. Never interpolate them into HTML, ST macros or template syntax.
export function label(value, limit = 48) {
    return typeof value === 'string' ? value.normalize('NFKC')
        .replace(/[\p{C}<>{}\[\]$`|\\]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, limit) : '';
}

export function coordinates(input) {
    const m = input.trim().match(/^(-?\d+(?:\.\d+)?)\s*[,，]\s*(-?\d+(?:\.\d+)?)$/);
    if (!m) return null;
    const p = { lat: Number(m[1]), lon: Number(m[2]) };
    return valid(p) ? p : null;
}

const rad = Math.PI / 180;
export function relative(a, b) {
    const lat = a.lat * rad, other = b.lat * rad, dl = (b.lon - a.lon) * rad;
    const h = Math.sin((lat - other) / 2) ** 2 + Math.cos(lat) * Math.cos(other) * Math.sin(dl / 2) ** 2;
    const distance = Math.round(12742000 * Math.asin(Math.min(1, Math.sqrt(h))));
    const angle = Math.atan2(Math.sin(dl) * Math.cos(other),
        Math.cos(lat) * Math.sin(other) - Math.sin(lat) * Math.cos(other) * Math.cos(dl));
    return { distance, direction: ['北','东北','东','东南','南','西南','西','西北'][(Math.round(angle / rad / 45) + 8) % 8] };
}

export const meters = n => n < 1000 ? n + '米' : +(n / 1000).toFixed(1) + '公里';
export const pointName = p => p.lat.toFixed(4) + ', ' + p.lon.toFixed(4);

function category(key, type) {
    if (/^(hospital|pharmacy|clinic|doctors|dentist|healthcare)$/.test(type)) return '医疗';
    if (/^(railway|public_transport|aeroway)$/.test(key) || /^(station|bus_stop|bus_station|ferry_terminal|subway_entrance|train_station|taxi)$/.test(type)) return '交通';
    if (/^(cafe|bar|pub|fast_food|food_court|restaurant|ice_cream|bakery|tea|coffee)$/.test(type)) return '餐饮';
    if (/^(natural|waterway|landuse)$/.test(key) || /^(park|garden|peak|wood|beach|nature_reserve)$/.test(type)) return '自然';
    if (/^(hotel|motel|guest_house|hostel|apartment)$/.test(type)) return '住宿';
    if (key === 'shop' || type === 'marketplace') return '商店';
    if (/^(tourism|historic|leisure|place)$/.test(key) || /^(museum|theatre|cinema|library|university)$/.test(type)) return '地标';
    return '公共';
}

export function featurePoint(f) {
    const q = f?.properties, [lon, lat] = f?.geometry?.coordinates ?? [];
    if (!q || !valid({ lat, lon })) return null;
    const name = label(q.name || q.street);
    if (!name) return null;
    const area = [...new Set([q.country, q.state, q.city, q.district].map(x => label(x, 20)).filter(x => x && x !== name))].join(' · ');
    return { name, lat, lon, area, kind: category(q.osm_key, q.osm_value), type: label(q.osm_value, 24) };
}

const interests = [
    ['医疗', /伤口|受伤|流血|医院|急救|看病|买药|药店|药房|诊所/],
    ['餐饮', /吃饭|饿|餐馆|饭店|面馆|咖啡|喝茶|吃点|午饭|早餐|晚饭|晚餐|美食/],
    ['交通', /赶车|地铁|坐车|乘车|车站|公交|火车|打车|渡口/],
    ['住宿', /住店|过夜|旅馆|酒店|住宿|投宿/],
    ['商店', /购物|买东西|超市|便利店|商场|补给/],
    ['自然', /散步|公园|郊游|踏青|河边|海边/],
];

const preciseNeeds = [
    [/买药|药店|药房/, /药局|药店|药房|pharmacy/i],
    [/看病|医院|诊所/, /医院|诊所|hospital|clinic/i],
    [/咖啡/, /咖啡|cafe|coffee/i],
    [/面馆|吃面/, /面馆|面店|拉面|面庄/],
];
function currentNeed(story) {
    const recent = typeof story === 'string' ? [{mes:story,is_user:true}] : story;
    const players = recent.filter(m => m.is_user);
    const ignored = new Set();
    for (const m of (players.length ? players : recent).slice().reverse()) {
        const parts = String(m.mes ?? '').slice(-300).split(/[，。；！？,;!?\n]|但是|改为|而是|还是想/);
        let preferred;
        for (const part of parts.reverse()) {
            const matches = interests.map(([kind,re])=>({kind,hit:part.match(re)}))
                .filter(x=>x.hit).sort((a,b)=>b.hit.index-a.hit.index);
            for (const {kind,hit} of matches) {
                if (ignored.has(kind) || preferred?.kind === kind) continue;
                const before = part.slice(0, hit.index);
                if (/(?:不需要|不用|不必|不去|不想|不要|不打算|别去|没必要|无需|不再|不|没).{0,5}$/.test(before)) {
                    ignored.add(kind);
                    continue;
                }
                preferred ??= {kind, ignored, specific:preciseNeeds.find(([re])=>re.test(part))?.[1]};
            }
        }
        if (preferred) return preferred;
    }
    return { ignored };
}

export function selectNearby(point, places, radius, count, story = '') {
    const { kind:need, specific, ignored } = currentNeed(story);
    const all = places.filter(valid).map(p => ({ ...p, name: label(p.name, 34), ...relative(point, p) }))
        .filter(p => p.name && !ignored.has(p.kind) && p.distance <= radius && p.distance > 3 && p.name !== point.name && !/^[\d -]+$/.test(p.name))
        .sort((a, b) => a.distance - b.distance);
    const used = new Set(), categories = new Map(), chosen = [];
    const origin = point.name?.replace(/(?:火车站|车站|站|駅)$/, '');
    function take(p) {
        const key = p.name.replace(/\s/g, '').toLowerCase();
        if (used.has(key) || chosen.length >= count || categories.get(p.kind) >= 2) return;
        if (p.kind === '交通' && p.distance < 100 && origin === p.name.replace(/(?:火车站|车站|站|駅)$/, '')) return;
        used.add(key);
        categories.set(p.kind, (categories.get(p.kind) || 0) + 1);
        chosen.push(p);
    }
    if (specific) {
        const match = all.find(p=>p.kind===need && specific.test(p.name+' '+(p.type??'')));
        if (match) take(match);
    }
    for (const p of all) if (p.kind === need && !categories.has(need)) take(p);
    for (const p of all) if (!categories.has(p.kind)) take(p);
    for (const p of all) take(p);
    return chosen;
}

export function summary(point, places, budget = 240) {
    if (!valid(point)) return '';
    const name = label(point.name, 36) || pointName(point);
    const area = label(point.area, 32);
    let result = '【剧情地理背景 · 仅供参考，距离为直线】\n当前位置：' + name + (area ? '（' + area + '）' : '');
    for (const p of places) {
        const line = '\n' + p.direction + '约' + meters(p.distance) + ' · ' + label(p.name, 32) + '（' + label(p.kind, 3) + '）';
        if (result.length + line.length <= budget) result += line;
    }
    return result;
}
