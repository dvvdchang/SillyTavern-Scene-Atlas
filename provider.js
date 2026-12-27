import { featurePoint, relative, valid, pointName, label } from './geo.js';
import { searchParams } from './places.js';

const tags = ['amenity', 'shop', 'tourism', 'leisure', 'historic', 'natural', 'waterway',
    'railway:station', 'highway:bus_stop', 'aeroway:aerodrome'];

export function createProvider(request = fetch, base = 'https://photon.komoot.io/', environment, relief) {
    const cache = new Map();
    let nextRequest = 0;
    async function query(path, params, signal, nearby = false, force = false) {
        const url = new URL(path, base);
        for (const [key,value] of Object.entries(params)) url.searchParams.set(key, value);
        if (nearby) for (const tag of Array.isArray(nearby)?nearby:tags) url.searchParams.append('osm_tag', tag);
        const cached = cache.get(url.href);
        if (!force && cached?.until > Date.now()) return cached.points;
        const delay = nextRequest - Date.now();
        nextRequest=Math.max(Date.now(),nextRequest)+1050;
        if (delay > 0) await new Promise(resolve => setTimeout(resolve, delay));
        signal.throwIfAborted();
        const timeout = AbortSignal.timeout(8000);
        let data;
        try {
            const res = await request(url, { signal: AbortSignal.any([signal, timeout]), credentials: 'omit', referrerPolicy: 'no-referrer' });
            if (res.status === 429) throw new Error('查询过于频繁，请稍后重试');
            if (!res.ok) throw new Error('地图服务暂不可用（' + res.status + '）');
            data = await res.json();
        } catch (e) {
            if (signal.aborted) throw e;
            if (timeout.aborted) throw new Error('地图查询超时，可稍后重试');
            if (e instanceof TypeError) throw new Error('无法连接地图服务，请检查网络');
            throw e;
        }
        if (!Array.isArray(data?.features)) throw new Error('地图数据格式异常');
        const points = data.features.filter(f => !nearby || f?.properties?.name).map(featurePoint).filter(Boolean);
        if (cache.size >= 40) cache.delete(cache.keys().next().value);
        cache.set(url.href, { until: Date.now() + 900000, points });
        return points;
    }

    return {
        search(name, signal, origin) {
            return query('api/', searchParams(label(name),origin), signal);
        },
        environment:environment?.get,
        relief:relief?.get,
        async nearby(point, radius, signal, { force = false } = {}) {
            if (!valid(point)) throw new Error('坐标超出地图范围');
            const pos = { lat: point.lat.toFixed(6), lon: point.lon.toFixed(6) };
            const all = await query('reverse', { ...pos, radius: radius / 1000, limit: 80 }, signal, true, force);
            return all.filter(p => relative(point, p).distance <= radius)
                .map(({name, lat, lon, kind, type, city, region, area}) => ({ name, lat, lon, kind, type, city, region, area }));
        },
        // One purpose-filtered search. No chat text or generated names
        // become Photon parameters. Never replace the normal local sample.
        async explore(point,radius,filters,signal) {
            if(!valid(point)||!Array.isArray(filters)||!filters.length||!Number.isFinite(radius)||radius<=0||radius>30000)return [];
            const pos={lat:point.lat.toFixed(6),lon:point.lon.toFixed(6)};
            const all=await query('reverse',{...pos,radius:radius/1000,limit:40},signal,filters);
            return all.filter(p=>relative(point,p).distance<=radius);
        },
        async reverse(point, signal) {
            const places = await query('reverse', { lat: point.lat.toFixed(6), lon:point.lon.toFixed(6), radius: 0.15, limit: 1 }, signal);
            const p = places[0];
            if (p && relative(point, p).distance <= 150) return { ...point, name: p.name + '附近', area: p.area, city:p.city, region:p.region };
            return { ...point, name: pointName(point) };
        },
        clear() { cache.clear(); environment?.clear(); relief?.clear(); },
    };
}
