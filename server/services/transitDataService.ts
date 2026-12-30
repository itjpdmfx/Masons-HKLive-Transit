import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import type {
  DatasetHealthItem,
  EtaItem,
  RouteDetailResponse,
  SearchResponse,
  StopEtaResponse,
  TransportMode,
  UnifiedRoute,
  UnifiedStop,
} from '../../shared/types.js';
import {
  MTR_LINE_MAP,
  MTR_LINES,
  MTR_STATIONS,
  getMtrLineGeometry,
  getMtrLineStops,
  getMtrUnifiedRoutes,
  getMtrUnifiedStops,
} from '../data/mtrData.js';
import {
  LRT_FALLBACK_ROUTES,
  LRT_STOPS,
  buildLrtUnifiedRoutes,
  getLrtUnifiedStops,
  type LrtRouteSeq,
} from '../data/lrtData.js';
import {
  HKKF_PIERS,
  HKKF_ROUTES,
  getHkkfUnifiedRoutes,
  getHkkfUnifiedStops,
} from '../data/ferryData.js';
import { compactSearchText, haversineMeters, normalizeSearchText } from '../utils/textNormalize.js';

const IS_VERCEL = Boolean(process.env.VERCEL);
const CACHE_DIR = IS_VERCEL
  ? path.join(os.tmpdir(), 'hk-live-transit-cache')
  : path.resolve(process.cwd(), '.cache');
const GEOM_CACHE_DIR = path.join(CACHE_DIR, 'route-geom');
const CTB_STOPS_CACHE = path.join(CACHE_DIR, 'ctb-stops.json');
const HKTD_META_CACHE = path.join(CACHE_DIR, 'hktd-meta.json');

try {
  fs.mkdirSync(GEOM_CACHE_DIR, { recursive: true });
} catch {
  // Ignore read-only filesystem edge cases
}

interface KmbRouteRaw {
  route: string;
  bound: 'O' | 'I';
  service_type: string;
  orig_en: string;
  orig_tc: string;
  orig_sc: string;
  dest_en: string;
  dest_tc: string;
  dest_sc: string;
}

interface KmbStopRaw {
  stop: string;
  name_en: string;
  name_tc: string;
  name_sc: string;
  lat: string;
  long: string;
}

interface CtbRouteRaw {
  co: string;
  route: string;
  orig_en: string;
  orig_tc: string;
  orig_sc: string;
  dest_en: string;
  dest_tc: string;
  dest_sc: string;
}

interface CtbStopRaw {
  stop: string;
  name_en: string;
  name_tc: string;
  name_sc: string;
  lat: string;
  long: string;
}

interface HktdRouteMeta {
  fare?: number;
  journeyTime?: number;
  companyCode?: string;
}

interface HktdCacheFile {
  updatedAt: string;
  busMeta: Record<string, HktdRouteMeta>;
  gmbMeta: Record<string, HktdRouteMeta>;
  gmbRoutes: UnifiedRoute[];
  ctbExtraStops: UnifiedStop[];
}

function isLongWinRoute(route: string): boolean {
  return /^(A|E|N|NA|R|S|X)\d/.test(route) && !/^N\d{3}$/.test(route)
    ? /^(A3|A4|E3|E4|NA3|NA4|N3|N4|R8|R3|R4|S1|S64|S65|X3|X4)/.test(route)
    : false;
}

async function fetchJson<T>(url: string, timeoutMs = 12000): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} for ${url}`);
    }
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchText(url: string, timeoutMs = 15000): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} for ${url}`);
    }
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

function computeMinutesFromIso(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return null;
  const diffMin = Math.round((ts - Date.now()) / 60000);
  return Math.max(0, diffMin);
}

function formatClock(iso: string | null | undefined): string {
  if (!iso) return '--:--';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '--:--';
  return d.toLocaleTimeString('zh-HK', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'Asia/Hong_Kong',
  });
}

function formatMinutesText(minutes: number | null, iso: string | null): { tc: string; en: string } {
  if (minutes === null) {
    return { tc: '暫無實時班次', en: 'No live ETA' };
  }
  if (minutes <= 0) {
    return { tc: '即將抵達', en: 'Arriving' };
  }
  const clock = iso ? ` (${formatClock(iso)})` : '';
  return {
    tc: `${minutes} 分鐘${clock}`,
    en: `${minutes} min${clock}`,
  };
}

class TransitDataService {
  private initialized = false;
  private initPromise: Promise<void> | null = null;

  // Master indexes
  private kmbRoutes: UnifiedRoute[] = [];
  private kmbStopsMap = new Map<string, UnifiedStop>();
  private kmbStopRoutesMap = new Map<string, Set<string>>();

  private ctbRoutes: UnifiedRoute[] = [];
  private ctbStopsMap = new Map<string, UnifiedStop>();
  private ctbStopRoutesMap = new Map<string, Set<string>>();

  private mtrRoutes: UnifiedRoute[] = getMtrUnifiedRoutes();
  private mtrStops: UnifiedStop[] = getMtrUnifiedStops();

  private lrtSequences: LrtRouteSeq[] = LRT_FALLBACK_ROUTES;
  private lrtRoutes: UnifiedRoute[] = buildLrtUnifiedRoutes(LRT_FALLBACK_ROUTES);
  private lrtStops: UnifiedStop[] = getLrtUnifiedStops(LRT_FALLBACK_ROUTES);

  private gmbRoutes: UnifiedRoute[] = [];
  private gmbRouteCodes: { region: 'HKI' | 'KLN' | 'NT'; route: string }[] = [];
  private gmbStopCache = new Map<string, { lat: number; lng: number }>();

  private ferryRoutes: UnifiedRoute[] = getHkkfUnifiedRoutes();
  private ferryStops: UnifiedStop[] = getHkkfUnifiedStops();

  // Route metadata (fares + journeyTime from HKTD GeoJSON)
  private busFareMeta = new Map<string, HktdRouteMeta>();
  private gmbFareMeta = new Map<string, HktdRouteMeta>();

  // Geometry cache
  private routeGeomMemCache = new Map<string, { coords: [number, number][]; source: RouteDetailResponse['geometrySource'] }>();

  // Dataset status tracking
  private health = new Map<string, DatasetHealthItem>();

  constructor() {
    this.loadDiskCaches();
    this.setHealth('mtr', 'Real-time MTR Train Info', 'MTR / data.gov.hk', 'live', this.mtrStops.length);
    this.setHealth('lrt', 'Real-time Light Rail Info', 'MTR / data.gov.hk', 'live', this.lrtStops.length);
    this.setHealth('ferry', 'HKKF Ferry Timetables & ETA', 'HKKF / data.gov.hk', 'live', this.ferryRoutes.length);
    this.setHealth('kmb', 'KMB & Long Win Bus ETA', 'KMB / data.etabus.gov.hk', 'loading');
    this.setHealth('ctb', 'Citybus Next Bus ETA', 'Citybus / rt.data.gov.hk', 'loading');
    this.setHealth('gmb', 'Green Minibus (GMB) ETA', 'TD / data.etagmb.gov.hk', 'loading');
    this.setHealth('geojson', 'Routes & Fares GeoJSON', 'TD / static.data.gov.hk', 'loading');
  }

  private setHealth(
    id: string,
    name: string,
    provider: string,
    status: DatasetHealthItem['status'],
    itemCount?: number,
  ) {
    this.health.set(id, {
      id,
      name,
      provider,
      status,
      itemCount,
      lastUpdated: new Date().toISOString(),
    });
  }

  public getDatasetHealth(): DatasetHealthItem[] {
    return Array.from(this.health.values());
  }

  private loadDiskCaches() {
    try {
      if (fs.existsSync(CTB_STOPS_CACHE)) {
        const list = JSON.parse(fs.readFileSync(CTB_STOPS_CACHE, 'utf8')) as UnifiedStop[];
        for (const s of list) {
          this.ctbStopsMap.set(s.stopId, s);
        }
      }
    } catch {
      // Ignore corrupt cache
    }

    try {
      if (fs.existsSync(HKTD_META_CACHE)) {
        const meta = JSON.parse(fs.readFileSync(HKTD_META_CACHE, 'utf8')) as HktdCacheFile;
        for (const [k, v] of Object.entries(meta.busMeta ?? {})) {
          this.busFareMeta.set(k, v);
        }
        for (const [k, v] of Object.entries(meta.gmbMeta ?? {})) {
          this.gmbFareMeta.set(k, v);
        }
        if (meta.gmbRoutes?.length) {
          this.gmbRoutes = meta.gmbRoutes;
        }
        if (meta.ctbExtraStops?.length) {
          for (const s of meta.ctbExtraStops) {
            if (!this.ctbStopsMap.has(s.stopId)) {
              this.ctbStopsMap.set(s.stopId, s);
            }
          }
        }
        this.setHealth(
          'geojson',
          'Routes & Fares GeoJSON',
          'TD / static.data.gov.hk',
          'live',
          this.busFareMeta.size + this.gmbFareMeta.size,
        );
      }
    } catch {
      // Ignore corrupt cache
    }
  }

  private persistCtbStopsTimer: NodeJS.Timeout | null = null;
  private schedulePersistCtbStops() {
    if (this.persistCtbStopsTimer) return;
    this.persistCtbStopsTimer = setTimeout(() => {
      this.persistCtbStopsTimer = null;
      try {
        const arr = Array.from(this.ctbStopsMap.values());
        fs.writeFileSync(CTB_STOPS_CACHE, JSON.stringify(arr), 'utf8');
      } catch {
        // non-fatal
      }
    }, 3000);
  }

  public async ensureInitialized(): Promise<void> {
    if (this.initialized) {
      // Self-heal any catalog that transiently failed during a cold start
      const retries: Promise<void>[] = [];
      if (this.kmbRoutes.length === 0) retries.push(this.loadKmbCatalog());
      if (this.ctbRoutes.length === 0) retries.push(this.loadCtbCatalog());
      if (this.gmbRouteCodes.length === 0) retries.push(this.loadGmbRegionalCatalog());
      if (retries.length > 0) {
        await Promise.allSettled(retries);
      }
      return;
    }
    if (this.initPromise) return this.initPromise;

    this.initPromise = (async () => {
      await Promise.allSettled([
        this.loadKmbCatalog(),
        this.loadCtbCatalog(),
        this.loadLrtCatalog(),
        this.loadGmbRegionalCatalog(),
      ]);
      this.initialized = true;
      this.initPromise = null;
      // Background non-blocking hydration (skip heavy 20MB GeoJSON download on ephemeral Vercel serverless cold starts)
      void this.loadKmbRouteStopIndexBackground();
      if (!IS_VERCEL) {
        void this.loadHktdFaresBackground();
      } else {
        this.setHealth(
          'geojson',
          'Routes & Fares GeoJSON',
          'TD / static.data.gov.hk (On-Demand)',
          'live',
          this.gmbRoutes.length,
        );
      }
    })();

    return this.initPromise;
  }

  private async loadKmbCatalog() {
    try {
      const [routeRes, stopRes] = await Promise.all([
        fetchJson<{ data: KmbRouteRaw[] }>('https://data.etabus.gov.hk/v1/transport/kmb/route/', 15000),
        fetchJson<{ data: KmbStopRaw[] }>('https://data.etabus.gov.hk/v1/transport/kmb/stop/', 20000),
      ]);

      this.kmbRoutes = (routeRes.data ?? []).map((r) => {
        const lwb = isLongWinRoute(r.route);
        const fareMeta = this.busFareMeta.get(`KMB:${r.route}`) ?? this.busFareMeta.get(`LWB:${r.route}`);
        return {
          id: `KMB:${r.route}:${r.bound}:${r.service_type}`,
          mode: 'KMB',
          operator: lwb ? 'LWB' : 'KMB',
          route: r.route,
          bound: r.bound,
          serviceType: r.service_type,
          origEn: r.orig_en,
          origTc: r.orig_tc,
          origSc: r.orig_sc,
          destEn: r.dest_en,
          destTc: r.dest_tc,
          destSc: r.dest_sc,
          color: lwb ? '#F37021' : '#E31E24',
          fare: fareMeta?.fare ? `HK$${fareMeta.fare.toFixed(1)}` : undefined,
          description: fareMeta?.journeyTime ? `全程約 ${fareMeta.journeyTime} 分鐘` : undefined,
        };
      });

      this.kmbStopsMap.clear();
      for (const s of stopRes.data ?? []) {
        const lat = Number.parseFloat(s.lat);
        const lng = Number.parseFloat(s.long);
        if (Number.isNaN(lat) || Number.isNaN(lng)) continue;
        this.kmbStopsMap.set(s.stop, {
          id: `KMB:${s.stop}`,
          stopId: s.stop,
          mode: 'KMB',
          nameEn: s.name_en,
          nameTc: s.name_tc,
          nameSc: s.name_sc,
          lat,
          lng,
        });
      }

      this.setHealth(
        'kmb',
        'KMB & Long Win Bus ETA',
        'KMB / data.etabus.gov.hk',
        'live',
        this.kmbRoutes.length,
      );
      console.log(`[Transit] KMB loaded: ${this.kmbRoutes.length} routes, ${this.kmbStopsMap.size} stops`);
    } catch (err) {
      console.error('[Transit] Failed to load KMB catalog:', (err as Error).message);
      this.setHealth('kmb', 'KMB & Long Win Bus ETA', 'KMB / data.etabus.gov.hk', 'degraded');
    }
  }

  private async loadKmbRouteStopIndexBackground() {
    try {
      const res = await fetchJson<{ data: { route: string; bound: string; service_type: string; stop: string }[] }>(
        'https://data.etabus.gov.hk/v1/transport/kmb/route-stop',
        25000,
      );
      this.kmbStopRoutesMap.clear();
      for (const row of res.data ?? []) {
        let set = this.kmbStopRoutesMap.get(row.stop);
        if (!set) {
          set = new Set<string>();
          this.kmbStopRoutesMap.set(row.stop, set);
        }
        set.add(row.route);
      }
      for (const [stopId, stop] of this.kmbStopsMap) {
        const rset = this.kmbStopRoutesMap.get(stopId);
        if (rset) stop.lines = Array.from(rset).slice(0, 20);
      }
      console.log(`[Transit] KMB stop-route index ready (${this.kmbStopRoutesMap.size} stops indexed)`);
    } catch (err) {
      console.warn('[Transit] KMB route-stop background index skipped:', (err as Error).message);
    }
  }

  private async loadCtbCatalog() {
    try {
      const res = await fetchJson<{ data: CtbRouteRaw[] }>(
        'https://rt.data.gov.hk/v2/transport/citybus/route/ctb',
        15000,
      );
      const out: UnifiedRoute[] = [];
      for (const r of res.data ?? []) {
        const fareMeta = this.busFareMeta.get(`CTB:${r.route}`);
        const fare = fareMeta?.fare ? `HK$${fareMeta.fare.toFixed(1)}` : undefined;
        const description = fareMeta?.journeyTime ? `全程約 ${fareMeta.journeyTime} 分鐘` : undefined;
        out.push({
          id: `CTB:${r.route}:O`,
          mode: 'CTB',
          operator: 'CTB',
          route: r.route,
          bound: 'O',
          origEn: r.orig_en,
          origTc: r.orig_tc,
          origSc: r.orig_sc,
          destEn: r.dest_en,
          destTc: r.dest_tc,
          destSc: r.dest_sc,
          color: '#EAB308',
          fare,
          description,
        });
        out.push({
          id: `CTB:${r.route}:I`,
          mode: 'CTB',
          operator: 'CTB',
          route: r.route,
          bound: 'I',
          origEn: r.dest_en,
          origTc: r.dest_tc,
          origSc: r.dest_sc,
          destEn: r.orig_en,
          destTc: r.orig_tc,
          destSc: r.orig_sc,
          color: '#EAB308',
          fare,
          description,
        });
      }
      this.ctbRoutes = out;
      this.setHealth(
        'ctb',
        'Citybus Next Bus ETA',
        'Citybus / rt.data.gov.hk',
        'live',
        this.ctbRoutes.length,
      );
      console.log(`[Transit] Citybus loaded: ${this.ctbRoutes.length} route bounds`);
    } catch (err) {
      console.error('[Transit] Failed to load Citybus catalog:', (err as Error).message);
      this.setHealth('ctb', 'Citybus Next Bus ETA', 'Citybus / rt.data.gov.hk', 'degraded');
    }
  }

  private async loadLrtCatalog() {
    try {
      const csv = await fetchText('https://opendata.mtr.com.hk/data/light_rail_routes_and_stops.csv', 10000);
      const grouped = new Map<string, { seq: number; stopId: string }[]>();
      for (const line of csv.split(/\r?\n/).slice(1)) {
        if (!line.trim()) continue;
        const [route, dir, _code, stopId, _tc, _en, seqStr] = line.split(',');
        if (!route || !dir || !stopId) continue;
        const key = `${route.trim()}:${dir.trim()}`;
        if (!grouped.has(key)) grouped.set(key, []);
        grouped.get(key)!.push({ seq: Number(seqStr) || 0, stopId: stopId.trim() });
      }
      const seqs: LrtRouteSeq[] = [];
      for (const [key, items] of grouped) {
        const [route, direction] = key.split(':');
        items.sort((a, b) => a.seq - b.seq);
        seqs.push({ route, direction, stopIds: items.map((i) => i.stopId) });
      }
      if (seqs.length > 0) {
        this.lrtSequences = seqs;
        this.lrtRoutes = buildLrtUnifiedRoutes(seqs);
        this.lrtStops = getLrtUnifiedStops(seqs);
      }
      this.setHealth('lrt', 'Real-time Light Rail Info', 'MTR / data.gov.hk', 'live', this.lrtRoutes.length);
      console.log(`[Transit] LRT loaded: ${this.lrtRoutes.length} route directions, ${this.lrtStops.length} stops`);
    } catch (err) {
      console.warn('[Transit] Using curated LRT fallback:', (err as Error).message);
    }
  }

  private async loadGmbRegionalCatalog() {
    try {
      const regions: ('HKI' | 'KLN' | 'NT')[] = ['HKI', 'KLN', 'NT'];
      const results = await Promise.all(
        regions.map(async (region) => {
          const res = await fetchJson<{ data: { routes: string[] } }>(
            `https://data.etagmb.gov.hk/route/${region}`,
            12000,
          );
          return (res.data?.routes ?? []).map((route) => ({ region, route }));
        }),
      );
      this.gmbRouteCodes = results.flat();

      // If we don't have hydrated GMB routes from HKTD JSON_GMB yet, seed lightweight route entries
      if (this.gmbRoutes.length === 0) {
        const regionLabel = { HKI: '港島專線小巴', KLN: '九龍專線小巴', NT: '新界專線小巴' };
        this.gmbRoutes = this.gmbRouteCodes.map(({ region, route }) => ({
          id: `GMB:${region}:${route}`,
          mode: 'GMB',
          operator: `GMB-${region}`,
          route,
          bound: '1',
          region,
          origEn: `${region} Green Minibus`,
          origTc: regionLabel[region],
          origSc: regionLabel[region].replace('專線', '专线').replace('島', '岛').replace('龍', '龙'),
          destEn: `Route ${route} (Click for live stops)`,
          destTc: `${route} 號線 (點擊查看實時路線)`,
          destSc: `${route} 号线 (点击查看实时路线)`,
          color: '#008751',
        }));
      }

      this.setHealth(
        'gmb',
        'Green Minibus (GMB) ETA',
        'TD / data.etagmb.gov.hk',
        'live',
        this.gmbRouteCodes.length,
      );
      console.log(`[Transit] GMB catalog loaded: ${this.gmbRouteCodes.length} regional routes`);
    } catch (err) {
      console.error('[Transit] Failed to load GMB catalog:', (err as Error).message);
      this.setHealth('gmb', 'Green Minibus (GMB) ETA', 'TD / data.etagmb.gov.hk', 'degraded');
    }
  }

  private async loadHktdFaresBackground() {
    // Skip re-downloading if cache is < 24h old
    try {
      if (fs.existsSync(HKTD_META_CACHE)) {
        const stat = fs.statSync(HKTD_META_CACHE);
        if (Date.now() - stat.mtimeMs < 24 * 60 * 60 * 1000 && this.gmbRoutes.length > 100) {
          return;
        }
      }
    } catch {
      // continue
    }

    try {
      console.log('[Transit] Hydrating HKTD GeoJSON (GMB routes & fares)...');
      // JSON_GMB.json is ~20MB and gives every GMB route_id, origin, destination, fare, journeyTime!
      const gmbGeo = await fetchJson<{
        features: {
          geometry?: { coordinates?: [number, number] };
          properties: {
            routeId: number;
            district: 'HKI' | 'KLN' | 'NT';
            routeNameE: string;
            routeNameC: string;
            routeNameS: string;
            locStartNameE: string;
            locStartNameC: string;
            locStartNameS: string;
            locEndNameE: string;
            locEndNameC: string;
            locEndNameS: string;
            routeSeq: number;
            fullFare?: number;
            journeyTime?: number;
          };
        }[];
      }>('https://static.data.gov.hk/td/routes-fares-geojson/JSON_GMB.json', 30000);

      const gmbSeen = new Map<string, UnifiedRoute>();
      const gmbMetaObj: Record<string, HktdRouteMeta> = {};

      for (const f of gmbGeo.features ?? []) {
        const p = f.properties;
        if (!p?.routeId || !p.routeNameE) continue;
        const key = `${p.routeId}:${p.routeSeq}`;
        if (!gmbSeen.has(key)) {
          const region = (p.district === 'HKI' || p.district === 'KLN' || p.district === 'NT'
            ? p.district
            : 'NT') as 'HKI' | 'KLN' | 'NT';
          gmbSeen.set(key, {
            id: `GMB:${region}:${p.routeNameE}:${p.routeId}:${p.routeSeq}`,
            mode: 'GMB',
            operator: `GMB-${region}`,
            route: p.routeNameE,
            bound: String(p.routeSeq),
            routeId: String(p.routeId),
            region,
            origEn: p.locStartNameE || region,
            origTc: p.locStartNameC || region,
            origSc: p.locStartNameS || p.locStartNameC || region,
            destEn: p.locEndNameE || p.routeNameE,
            destTc: p.locEndNameC || p.routeNameC,
            destSc: p.locEndNameS || p.locEndNameC || p.routeNameS,
            color: '#008751',
            fare: typeof p.fullFare === 'number' ? `HK$${p.fullFare.toFixed(1)}` : undefined,
            description: p.journeyTime ? `全程約 ${p.journeyTime} 分鐘` : undefined,
          });
          gmbMetaObj[`${region}:${p.routeNameE}`] = {
            fare: p.fullFare,
            journeyTime: p.journeyTime,
            companyCode: 'GMB',
          };
        }
      }

      if (gmbSeen.size > 0) {
        this.gmbRoutes = Array.from(gmbSeen.values());
        for (const [k, v] of Object.entries(gmbMetaObj)) this.gmbFareMeta.set(k, v);
      }

      const payload: HktdCacheFile = {
        updatedAt: new Date().toISOString(),
        busMeta: Object.fromEntries(this.busFareMeta.entries()),
        gmbMeta: gmbMetaObj,
        gmbRoutes: this.gmbRoutes,
        ctbExtraStops: [],
      };
      fs.writeFileSync(HKTD_META_CACHE, JSON.stringify(payload), 'utf8');
      this.setHealth(
        'geojson',
        'Routes & Fares GeoJSON',
        'TD / static.data.gov.hk',
        'live',
        this.gmbRoutes.length,
      );
      console.log(`[Transit] HKTD JSON_GMB hydrated: ${this.gmbRoutes.length} GMB route directions with fares & journey times`);
    } catch (err) {
      console.warn('[Transit] HKTD GeoJSON background hydration skipped:', (err as Error).message);
      this.setHealth('geojson', 'Routes & Fares GeoJSON', 'TD / static.data.gov.hk', 'degraded');
    }
  }

  private getAllRoutes(mode?: TransportMode | 'ALL'): UnifiedRoute[] {
    if (mode && mode !== 'ALL') {
      switch (mode) {
        case 'KMB':
          return this.kmbRoutes;
        case 'CTB':
          return this.ctbRoutes;
        case 'MTR':
          return this.mtrRoutes;
        case 'LRT':
          return this.lrtRoutes;
        case 'GMB':
          return this.gmbRoutes;
        case 'FERRY':
          return this.ferryRoutes;
      }
    }
    return [
      ...this.mtrRoutes,
      ...this.kmbRoutes,
      ...this.ctbRoutes,
      ...this.lrtRoutes,
      ...this.gmbRoutes,
      ...this.ferryRoutes,
    ];
  }

  private getAllStops(mode?: TransportMode | 'ALL'): UnifiedStop[] {
    if (mode && mode !== 'ALL') {
      switch (mode) {
        case 'KMB':
          return Array.from(this.kmbStopsMap.values());
        case 'CTB':
          return Array.from(this.ctbStopsMap.values());
        case 'MTR':
          return this.mtrStops;
        case 'LRT':
          return this.lrtStops;
        case 'FERRY':
          return this.ferryStops;
        case 'GMB':
          return [];
      }
    }
    return [
      ...this.mtrStops,
      ...this.lrtStops,
      ...this.ferryStops,
      ...Array.from(this.kmbStopsMap.values()),
      ...Array.from(this.ctbStopsMap.values()),
    ];
  }

  public async search(query: string, mode: TransportMode | 'ALL' = 'ALL', limit = 30): Promise<SearchResponse> {
    await this.ensureInitialized();
    const rawQ = query.trim();
    const normQ = normalizeSearchText(rawQ);
    const compactQ = compactSearchText(rawQ);

    const allRoutes = this.getAllRoutes(mode);
    const allStops = this.getAllStops(mode);

    if (!compactQ) {
      // When specifically filtering MTR, show ALL 10 official Hong Kong MTR lines!
      if (mode === 'MTR') {
        const majorMtrStops = ['MTR:HOK', 'MTR:CEN', 'MTR:KOW', 'MTR:MOK', 'MTR:KWT', 'MTR:TSY', 'MTR:AIR', 'MTR:TUC', 'MTR:ADM', 'MTR:HUH']
          .map((id) => allStops.find((s) => s.id === id))
          .filter((x): x is UnifiedStop => Boolean(x));
        return {
          query: rawQ,
          routes: allRoutes,
          stops: majorMtrStops,
          totalRoutes: allRoutes.length,
          totalStops: allStops.length,
        };
      }

      // Featured starter routes including ALL 10 MTR lines + popular KMB, Citybus, LRT & Ferry routes
      const featuredIds = new Set([
        'MTR:TWL',
        'MTR:KTL',
        'MTR:ISL',
        'MTR:TCL',
        'MTR:AEL',
        'MTR:EAL',
        'MTR:TML',
        'MTR:TKL',
        'MTR:SIL',
        'MTR:DRL',
        'KMB:1A:O:1',
        'KMB:968:O:1',
        'KMB:6:O:1',
        'KMB:A31:O:1',
        'CTB:720:O',
        'CTB:A21:O',
        'CTB:969:O',
        'LRT:505:1',
        'FERRY:2:outbound',
      ]);
      const featured = allRoutes.filter((r) => featuredIds.has(r.id));
      const fallback = featured.length > 0 ? featured : allRoutes.slice(0, 20);
      const majorStops = ['MTR:HOK', 'MTR:CEN', 'MTR:MOK', 'MTR:KWT', 'MTR:AIR', 'MTR:TUC', 'MTR:TST', 'MTR:ADM', 'MTR:HUH', 'FERRY:1']
        .map((id) => allStops.find((s) => s.id === id))
        .filter((x): x is UnifiedStop => Boolean(x));

      return {
        query: rawQ,
        routes: fallback.slice(0, limit),
        stops: majorStops.length > 0 ? majorStops : allStops.slice(0, 10),
        totalRoutes: allRoutes.length,
        totalStops: allStops.length,
      };
    }

    // Friendly MTR line color / common nickname aliases (e.g. "green line", "綠線", "機場", "airport", "tung chung")
    const mtrAliases: Record<string, string[]> = {
      KTL: ['green', 'greenline', '綠綫', '綠線', '绿线', '觀塘', '观塘', 'kwuntong'],
      TWL: ['red', 'redline', '紅綫', '紅線', '红线', '荃灣', '荃湾', 'tsuenwan'],
      ISL: ['blue', 'blueline', '藍綫', '藍線', '蓝线', '港島', '港岛', 'island'],
      TCL: ['orange', 'orangeline', '橙綫', '橙線', '橙线', '東涌', '东涌', 'tungchung', '香港'],
      AEL: ['airport', 'airportexpress', 'teal', '機場', '机场', '博覽館', '博览馆', '機鐵', '机铁', '香港'],
      TKL: ['purple', 'purpleline', '紫綫', '紫線', '紫线', '將軍澳', '将军澳', 'tseungkwano'],
      EAL: ['lightblue', '東鐵', '东铁', 'eastrain', 'eastrail'],
      TML: ['brown', '啡綫', '屯馬', '屯马', 'tuenma'],
      SIL: ['yellow', 'lime', '南港島', '南港岛', 'southisland'],
      DRL: ['pink', 'disney', 'disneyland', '迪士尼'],
    };

    // Score & rank routes
    const scoredRoutes: { route: UnifiedRoute; score: number }[] = [];
    for (const r of allRoutes) {
      const routeCompact = compactSearchText(r.route);
      const origNorm = normalizeSearchText(`${r.origTc} ${r.origSc} ${r.origEn}`);
      const destNorm = normalizeSearchText(`${r.destTc} ${r.destSc} ${r.destEn}`);
      const descNorm = normalizeSearchText(`${r.description ?? ''} ${r.operator}`);

      let score = 0;
      if (r.mode === 'MTR') {
        const aliases = mtrAliases[r.route] ?? [];
        if (aliases.some((a) => compactQ.includes(compactSearchText(a)) || compactSearchText(a).includes(compactQ))) {
          score = 880;
        }
      }
      if (routeCompact === compactQ) {
        score = 1000;
        if (r.serviceType === '1' || !r.serviceType) score += 20;
        if (r.bound === 'O' || r.bound === '1' || r.bound === 'BOTH' || r.bound === 'outbound') score += 5;
      } else if (routeCompact.startsWith(compactQ)) {
        score = Math.max(score, 700 - Math.min(routeCompact.length - compactQ.length, 10) * 15);
      } else if (routeCompact.includes(compactQ)) {
        score = Math.max(score, 450);
      } else if (destNorm.includes(normQ) || origNorm.includes(normQ) || descNorm.includes(normQ)) {
        score = Math.max(score, r.mode === 'MTR' ? 420 : 320);
      } else {
        const combinedCompact = compactSearchText(`${r.route}${r.origTc}${r.destTc}${r.description ?? ''}`);
        if (combinedCompact.includes(compactQ)) {
          score = Math.max(score, 220);
        }
      }

      if (score > 0) {
        scoredRoutes.push({ route: r, score });
      }
    }

    scoredRoutes.sort((a, b) => b.score - a.score || a.route.route.localeCompare(b.route.route, undefined, { numeric: true }));

    // Score & rank stops
    const scoredStops: { stop: UnifiedStop; score: number }[] = [];
    for (const s of allStops) {
      const tcNorm = normalizeSearchText(s.nameTc);
      const scNorm = normalizeSearchText(s.nameSc);
      const enNorm = normalizeSearchText(s.nameEn);
      const codeNorm = compactSearchText(s.stopId);

      let score = 0;
      if (codeNorm === compactQ || tcNorm === normQ || enNorm === normQ) {
        score = 1000;
      } else if (tcNorm.startsWith(normQ) || enNorm.startsWith(normQ) || scNorm.startsWith(normQ)) {
        score = 720;
      } else if (tcNorm.includes(normQ) || enNorm.includes(normQ) || scNorm.includes(normQ)) {
        score = 500;
      } else if (compactSearchText(`${s.nameTc}${s.nameEn}`).includes(compactQ)) {
        score = 350;
      }

      if (score > 0) {
        if (s.mode === 'MTR') score += 120;
        if (s.mode === 'LRT' || s.mode === 'FERRY') score += 40;
        scoredStops.push({ stop: s, score });
      }
    }

    scoredStops.sort((a, b) => b.score - a.score);

    return {
      query: rawQ,
      routes: scoredRoutes.slice(0, limit).map((x) => x.route),
      stops: scoredStops.slice(0, limit).map((x) => x.stop),
      totalRoutes: scoredRoutes.length,
      totalStops: scoredStops.length,
    };
  }

  public async findNearbyStops(lat: number, lng: number, radiusMeters = 850, limit = 25): Promise<UnifiedStop[]> {
    await this.ensureInitialized();
    const allStops = this.getAllStops('ALL');
    const near: UnifiedStop[] = [];
    for (const s of allStops) {
      if (!s.lat || !s.lng) continue;
      // Fast bounding box pre-filter (~0.01 deg ~ 1.1km)
      if (Math.abs(s.lat - lat) > 0.018 || Math.abs(s.lng - lng) > 0.018) continue;
      const dist = haversineMeters(lat, lng, s.lat, s.lng);
      if (dist <= radiusMeters) {
        near.push({ ...s, distanceMeters: dist });
      }
    }
    near.sort((a, b) => (a.distanceMeters ?? 0) - (b.distanceMeters ?? 0));
    return near.slice(0, limit);
  }

  private async resolveCtbStops(stopIds: string[]): Promise<Map<string, UnifiedStop>> {
    const missing = stopIds.filter((id) => !this.ctbStopsMap.has(id));
    if (missing.length > 0) {
      const concurrency = 10;
      for (let i = 0; i < missing.length; i += concurrency) {
        const batch = missing.slice(i, i + concurrency);
        await Promise.allSettled(
          batch.map(async (stopId) => {
            const res = await fetchJson<{ data: CtbStopRaw }>(
              `https://rt.data.gov.hk/v2/transport/citybus/stop/${encodeURIComponent(stopId)}`,
              8000,
            );
            const d = res.data;
            if (!d) return;
            const lat = Number.parseFloat(d.lat);
            const lng = Number.parseFloat(d.long);
            if (Number.isNaN(lat) || Number.isNaN(lng)) return;
            this.ctbStopsMap.set(stopId, {
              id: `CTB:${stopId}`,
              stopId,
              mode: 'CTB',
              nameEn: d.name_en,
              nameTc: d.name_tc,
              nameSc: d.name_sc,
              lat,
              lng,
            });
          }),
        );
      }
      this.schedulePersistCtbStops();
    }
    const out = new Map<string, UnifiedStop>();
    for (const id of stopIds) {
      const s = this.ctbStopsMap.get(id);
      if (s) out.set(id, s);
    }
    return out;
  }

  private async resolveRoadGeometry(
    cacheKey: string,
    stops: UnifiedStop[],
  ): Promise<{ coords: [number, number][]; source: RouteDetailResponse['geometrySource'] }> {
    const valid = stops.filter((s) => Number.isFinite(s.lat) && Number.isFinite(s.lng) && s.lat > 22 && s.lng > 113);
    const fallback: [number, number][] = valid.map((s) => [s.lat, s.lng]);
    if (valid.length < 2) {
      return { coords: fallback, source: 'stop-sequence' };
    }

    const mem = this.routeGeomMemCache.get(cacheKey);
    if (mem) return mem;

    const safeFile = path.join(GEOM_CACHE_DIR, `${cacheKey.replace(/[^a-zA-Z0-9_-]/g, '_')}.json`);
    try {
      if (fs.existsSync(safeFile)) {
        const parsed = JSON.parse(fs.readFileSync(safeFile, 'utf8')) as {
          coords: [number, number][];
          source: RouteDetailResponse['geometrySource'];
        };
        if (parsed.coords?.length >= 2) {
          this.routeGeomMemCache.set(cacheKey, parsed);
          return parsed;
        }
      }
    } catch {
      // continue
    }

    // Snap along real Hong Kong roads using OSRM driving route (chunked for long bus routes)
    try {
      const chunkSize = 42;
      const combined: [number, number][] = [];
      for (let i = 0; i < valid.length; i += chunkSize - 1) {
        const slice = valid.slice(i, i + chunkSize);
        if (slice.length < 2) break;
        const coordStr = slice.map((s) => `${s.lng.toFixed(6)},${s.lat.toFixed(6)}`).join(';');
        const url = `https://router.project-osrm.org/route/v1/driving/${coordStr}?overview=simplified&geometries=geojson`;
        const res = await fetchJson<{
          code: string;
          routes?: { geometry?: { coordinates: [number, number][] } }[];
        }>(url, 3200);
        const geo = res.routes?.[0]?.geometry?.coordinates;
        if (!geo?.length) throw new Error('Empty OSRM geometry');
        const latLngs: [number, number][] = geo.map(([lng, lat]) => [lat, lng]);
        if (combined.length > 0) latLngs.shift();
        combined.push(...latLngs);
      }

      if (combined.length >= 2) {
        const result = { coords: combined, source: 'hktd-geojson' as const };
        this.routeGeomMemCache.set(cacheKey, result);
        try {
          fs.writeFileSync(safeFile, JSON.stringify(result), 'utf8');
        } catch {
          // ignore
        }
        return result;
      }
    } catch {
      // Graceful fallback to stop sequence polyline
    }

    return { coords: fallback, source: 'stop-sequence' };
  }

  public async getRouteDetail(routeIdKey: string): Promise<RouteDetailResponse> {
    await this.ensureInitialized();

    const parts = routeIdKey.split(':');
    const mode = parts[0] as TransportMode;

    if (mode === 'MTR') {
      const lineCode = parts[1];
      const line = MTR_LINE_MAP.get(lineCode);
      if (!line) throw new Error(`Unknown MTR line: ${lineCode}`);
      const route = this.mtrRoutes.find((r) => r.route === lineCode)!;
      const stops = getMtrLineStops(lineCode);
      const geometry = getMtrLineGeometry(lineCode);
      return {
        route,
        stops,
        geometry,
        geometrySource: 'mtr-track',
        oppositeRoute: null,
        variants: [],
      };
    }

    if (mode === 'LRT') {
      const [, routeNo, dir = '1'] = parts;
      const seq =
        this.lrtSequences.find((s) => s.route === routeNo && s.direction === dir) ??
        this.lrtSequences.find((s) => s.route === routeNo);
      if (!seq) throw new Error(`Unknown LRT route: ${routeNo}`);
      const route =
        this.lrtRoutes.find((r) => r.route === seq.route && r.bound === seq.direction) ??
        buildLrtUnifiedRoutes([seq])[0];
      const opposite =
        this.lrtRoutes.find((r) => r.route === seq.route && r.bound !== seq.direction) ?? null;
      const stops: UnifiedStop[] = seq.stopIds
        .map((sid, idx) => {
          const st = LRT_STOPS[sid];
          if (!st) return null;
          return {
            id: `LRT:${st.stopId}`,
            stopId: st.stopId,
            mode: 'LRT' as const,
            nameEn: st.nameEn,
            nameTc: st.nameTc,
            nameSc: st.nameSc,
            lat: st.lat,
            lng: st.lng,
            seq: idx + 1,
            lines: [seq.route],
          };
        })
        .filter((x): x is NonNullable<typeof x> => x !== null);
      return {
        route,
        stops,
        geometry: stops.map((s) => [s.lat, s.lng]),
        geometrySource: 'mtr-track',
        oppositeRoute: opposite,
        variants: this.lrtRoutes.filter((r) => r.route === seq.route),
      };
    }

    if (mode === 'FERRY') {
      const [, idStr, bound = 'outbound'] = parts;
      const fRoute = HKKF_ROUTES.find((r) => String(r.routeId) === idStr);
      if (!fRoute) throw new Error(`Unknown Ferry route: ${idStr}`);
      const route =
        this.ferryRoutes.find((r) => r.routeId === idStr && r.bound === bound) ?? this.ferryRoutes[0];
      const opposite =
        this.ferryRoutes.find((r) => r.routeId === idStr && r.bound !== bound) ?? null;
      const isOut = bound === 'outbound';
      const fromPier = HKKF_PIERS[isOut ? fRoute.fromPierId : fRoute.toPierId];
      const toPier = HKKF_PIERS[isOut ? fRoute.toPierId : fRoute.fromPierId];
      const stops: UnifiedStop[] = [fromPier, toPier].map((p, idx) => ({
        id: `FERRY:${p.pierId}`,
        stopId: String(p.pierId),
        mode: 'FERRY',
        nameEn: p.nameEn,
        nameTc: p.nameTc,
        nameSc: p.nameSc,
        lat: p.lat,
        lng: p.lng,
        seq: idx + 1,
        lines: [String(fRoute.routeId)],
      }));
      const geometry = isOut ? fRoute.waypointsOutbound : [...fRoute.waypointsOutbound].reverse();
      return {
        route,
        stops,
        geometry,
        geometrySource: 'hktd-geojson',
        fare: fRoute.fare,
        oppositeRoute: opposite,
        variants: [],
      };
    }

    if (mode === 'KMB') {
      const [, routeNo, bound = 'O', serviceType = '1'] = parts;
      const dirWord = bound === 'I' ? 'inbound' : 'outbound';
      const route =
        this.kmbRoutes.find((r) => r.route === routeNo && r.bound === bound && r.serviceType === serviceType) ??
        this.kmbRoutes.find((r) => r.route === routeNo && r.bound === bound) ??
        this.kmbRoutes.find((r) => r.route === routeNo);
      if (!route) throw new Error(`Unknown KMB route: ${routeNo}`);

      const rsRes = await fetchJson<{ data: { seq: string; stop: string }[] }>(
        `https://data.etabus.gov.hk/v1/transport/kmb/route-stop/${encodeURIComponent(route.route)}/${dirWord}/${encodeURIComponent(route.serviceType ?? '1')}`,
        12000,
      );

      const stops: UnifiedStop[] = [];
      for (const item of rsRes.data ?? []) {
        const s = this.kmbStopsMap.get(item.stop);
        if (s) {
          stops.push({ ...s, seq: Number(item.seq) });
        }
      }

      const oppositeBound = route.bound === 'O' ? 'I' : 'O';
      const opposite =
        this.kmbRoutes.find(
          (r) => r.route === route.route && r.bound === oppositeBound && r.serviceType === route.serviceType,
        ) ??
        this.kmbRoutes.find((r) => r.route === route.route && r.bound === oppositeBound) ??
        null;
      const variants = this.kmbRoutes.filter((r) => r.route === route.route && r.bound === route.bound);
      const geom = await this.resolveRoadGeometry(`KMB_${route.route}_${route.bound}_${route.serviceType}`, stops);

      return {
        route,
        stops,
        geometry: geom.coords,
        geometrySource: geom.source,
        fare: route.fare,
        oppositeRoute: opposite,
        variants,
      };
    }

    if (mode === 'CTB') {
      const [, routeNo, bound = 'O'] = parts;
      const dirWord = bound === 'I' ? 'inbound' : 'outbound';
      const route =
        this.ctbRoutes.find((r) => r.route === routeNo && r.bound === bound) ??
        this.ctbRoutes.find((r) => r.route === routeNo);
      if (!route) throw new Error(`Unknown Citybus route: ${routeNo}`);

      const rsRes = await fetchJson<{ data: { seq: number; stop: string }[] }>(
        `https://rt.data.gov.hk/v2/transport/citybus/route-stop/ctb/${encodeURIComponent(route.route)}/${dirWord}`,
        12000,
      );

      let rows = rsRes.data ?? [];
      let actualBound = bound;
      // Some circular Citybus routes only return stops on outbound
      if (rows.length === 0 && bound === 'I') {
        const alt = await fetchJson<{ data: { seq: number; stop: string }[] }>(
          `https://rt.data.gov.hk/v2/transport/citybus/route-stop/ctb/${encodeURIComponent(route.route)}/outbound`,
          12000,
        );
        rows = alt.data ?? [];
        actualBound = 'O';
      }

      const stopIds = rows.map((r) => r.stop);
      const stopMap = await this.resolveCtbStops(stopIds);

      // Update CTB stop -> routes reverse index
      for (const sid of stopIds) {
        let set = this.ctbStopRoutesMap.get(sid);
        if (!set) {
          set = new Set<string>();
          this.ctbStopRoutesMap.set(sid, set);
        }
        set.add(route.route);
        const st = this.ctbStopsMap.get(sid);
        if (st) st.lines = Array.from(set);
      }

      const stops: UnifiedStop[] = rows
        .map((r) => {
          const s = stopMap.get(r.stop);
          return s ? { ...s, seq: r.seq } : null;
        })
        .filter((x): x is NonNullable<typeof x> => x !== null);

      const oppositeBound = actualBound === 'O' ? 'I' : 'O';
      const opposite = this.ctbRoutes.find((r) => r.route === route.route && r.bound === oppositeBound) ?? null;
      const geom = await this.resolveRoadGeometry(`CTB_${route.route}_${actualBound}`, stops);

      return {
        route,
        stops,
        geometry: geom.coords,
        geometrySource: geom.source,
        fare: route.fare,
        oppositeRoute: opposite,
        variants: [],
      };
    }

    if (mode === 'GMB') {
      // Formats: GMB:KLN:16  or  GMB:KLN:16:2004629:1
      const [, region, routeCode, routeIdArg, seqArg] = parts;
      let routeId = routeIdArg;
      let routeSeq = seqArg || '1';
      let matchedRoute = this.gmbRoutes.find((r) => r.id === routeIdKey);

      const routeInfoRes = await fetchJson<{
        data: {
          route_id: number;
          description_tc: string;
          description_sc: string;
          description_en: string;
          directions: {
            route_seq: number;
            orig_tc: string;
            orig_sc: string;
            orig_en: string;
            dest_tc: string;
            dest_sc: string;
            dest_en: string;
          }[];
        }[];
      }>(`https://data.etagmb.gov.hk/route/${encodeURIComponent(region)}/${encodeURIComponent(routeCode)}`, 12000);

      const variations = routeInfoRes.data ?? [];
      const chosenVar =
        (routeId ? variations.find((v) => String(v.route_id) === routeId) : variations[0]) ?? variations[0];
      if (!chosenVar) throw new Error(`GMB route ${region} ${routeCode} not found`);
      routeId = String(chosenVar.route_id);
      const chosenDir =
        chosenVar.directions.find((d) => String(d.route_seq) === routeSeq) ?? chosenVar.directions[0];
      routeSeq = String(chosenDir?.route_seq ?? 1);

      const fareMeta = this.gmbFareMeta.get(`${region}:${routeCode}`);
      matchedRoute = {
        id: `GMB:${region}:${routeCode}:${routeId}:${routeSeq}`,
        mode: 'GMB',
        operator: `GMB-${region}`,
        route: routeCode,
        bound: routeSeq,
        routeId,
        region: region as 'HKI' | 'KLN' | 'NT',
        origEn: chosenDir?.orig_en ?? routeCode,
        origTc: chosenDir?.orig_tc ?? routeCode,
        origSc: chosenDir?.orig_sc ?? chosenDir?.orig_tc ?? routeCode,
        destEn: chosenDir?.dest_en ?? routeCode,
        destTc: chosenDir?.dest_tc ?? routeCode,
        destSc: chosenDir?.dest_sc ?? chosenDir?.dest_tc ?? routeCode,
        color: '#008751',
        fare: fareMeta?.fare ? `HK$${fareMeta.fare.toFixed(1)}` : matchedRoute?.fare,
        description: chosenVar.description_tc || matchedRoute?.description,
      };

      const rsRes = await fetchJson<{
        data: {
          route_stops: {
            stop_seq: number;
            stop_id: number;
            name_tc: string;
            name_sc: string;
            name_en: string;
          }[];
        };
      }>(`https://data.etagmb.gov.hk/route-stop/${routeId}/${routeSeq}`, 12000);

      const rawStops = rsRes.data?.route_stops ?? [];
      // Resolve GMB stop coordinates in parallel batches
      const missingIds = rawStops
        .map((s) => String(s.stop_id))
        .filter((id) => !this.gmbStopCache.has(id));
      for (let i = 0; i < missingIds.length; i += 10) {
        const batch = missingIds.slice(i, i + 10);
        await Promise.allSettled(
          batch.map(async (sid) => {
            const sRes = await fetchJson<{
              data?: { coordinates?: { wgs84?: { latitude: number; longitude: number } } };
            }>(`https://data.etagmb.gov.hk/stop/${sid}`, 8000);
            const w = sRes.data?.coordinates?.wgs84;
            if (w && Number.isFinite(w.latitude) && Number.isFinite(w.longitude)) {
              this.gmbStopCache.set(sid, { lat: w.latitude, lng: w.longitude });
            }
          }),
        );
      }

      const stops: UnifiedStop[] = rawStops
        .map((s) => {
          const coord = this.gmbStopCache.get(String(s.stop_id));
          if (!coord) return null;
          return {
            id: `GMB:${s.stop_id}`,
            stopId: String(s.stop_id),
            mode: 'GMB' as const,
            nameEn: s.name_en.trim(),
            nameTc: s.name_tc.trim(),
            nameSc: (s.name_sc || s.name_tc).trim(),
            lat: coord.lat,
            lng: coord.lng,
            seq: s.stop_seq,
          };
        })
        .filter((x): x is NonNullable<typeof x> => x !== null);

      const oppDir = chosenVar.directions.find((d) => String(d.route_seq) !== routeSeq);
      const opposite: UnifiedRoute | null = oppDir
        ? {
            ...matchedRoute,
            id: `GMB:${region}:${routeCode}:${routeId}:${oppDir.route_seq}`,
            bound: String(oppDir.route_seq),
            origEn: oppDir.orig_en,
            origTc: oppDir.orig_tc,
            origSc: oppDir.orig_sc,
            destEn: oppDir.dest_en,
            destTc: oppDir.dest_tc,
            destSc: oppDir.dest_sc,
          }
        : null;

      const geom = await this.resolveRoadGeometry(`GMB_${routeId}_${routeSeq}`, stops);
      return {
        route: matchedRoute,
        stops,
        geometry: geom.coords,
        geometrySource: geom.source,
        fare: matchedRoute.fare,
        oppositeRoute: opposite,
        variants: [],
      };
    }

    throw new Error(`Unsupported route id: ${routeIdKey}`);
  }

  public async getEta(params: {
    mode: TransportMode;
    stopId: string;
    route?: string;
    bound?: string;
    serviceType?: string;
    routeId?: string;
    stopSeq?: string;
    lineCode?: string;
  }): Promise<StopEtaResponse> {
    await this.ensureInitialized();
    const { mode, stopId, route, bound, serviceType = '1', routeId, stopSeq, lineCode } = params;

    if (mode === 'KMB') {
      const stop = this.kmbStopsMap.get(stopId) ?? null;
      const url = route
        ? `https://data.etabus.gov.hk/v1/transport/kmb/eta/${encodeURIComponent(stopId)}/${encodeURIComponent(route)}/${encodeURIComponent(serviceType)}`
        : `https://data.etabus.gov.hk/v1/transport/kmb/stop-eta/${encodeURIComponent(stopId)}`;

      const res = await fetchJson<{
        generated_timestamp: string;
        data: {
          co: string;
          route: string;
          dir: string;
          service_type: number;
          seq: number;
          dest_tc: string;
          dest_sc: string;
          dest_en: string;
          eta_seq: number;
          eta: string | null;
          rmk_tc: string;
          rmk_sc: string;
          rmk_en: string;
          data_timestamp: string;
        }[];
      }>(url, 10000);

      let rows = res.data ?? [];
      if (bound && route) {
        const filtered = rows.filter((r) => r.dir === bound);
        if (filtered.length > 0) rows = filtered;
      }

      const etas: EtaItem[] = rows.map((r) => {
        const minutes = computeMinutesFromIso(r.eta);
        const txt = formatMinutesText(minutes, r.eta);
        return {
          etaSeq: r.eta_seq,
          eta: r.eta,
          minutes,
          timeTextTc: txt.tc,
          timeTextEn: txt.en,
          destEn: r.dest_en,
          destTc: r.dest_tc,
          destSc: r.dest_sc || r.dest_tc,
          direction: r.dir,
          route: r.route,
          operator: isLongWinRoute(r.route) ? 'LWB' : r.co || 'KMB',
          remarkEn: r.rmk_en || undefined,
          remarkTc: r.rmk_tc || undefined,
          remarkSc: r.rmk_sc || undefined,
          dataTimestamp: r.data_timestamp,
        };
      });

      return {
        stop,
        route,
        mode: 'KMB',
        generatedAt: res.generated_timestamp ?? new Date().toISOString(),
        etas,
      };
    }

    if (mode === 'CTB') {
      let stop = this.ctbStopsMap.get(stopId) ?? null;
      if (!stop) {
        const m = await this.resolveCtbStops([stopId]);
        stop = m.get(stopId) ?? null;
      }

      if (route) {
        const res = await fetchJson<{
          generated_timestamp: string;
          data: {
            co: string;
            route: string;
            dir: string;
            seq: number;
            dest_tc: string;
            dest_sc: string;
            dest_en: string;
            eta_seq: number;
            eta: string | null;
            rmk_tc: string;
            rmk_sc: string;
            rmk_en: string;
            data_timestamp: string;
          }[];
        }>(
          `https://rt.data.gov.hk/v2/transport/citybus/eta/CTB/${encodeURIComponent(stopId)}/${encodeURIComponent(route)}`,
          10000,
        );
        let rows = res.data ?? [];
        if (bound) {
          const filtered = rows.filter((r) => r.dir === bound);
          if (filtered.length > 0) rows = filtered;
        }
        const etas: EtaItem[] = rows.map((r) => {
          const minutes = computeMinutesFromIso(r.eta);
          const txt = formatMinutesText(minutes, r.eta);
          return {
            etaSeq: r.eta_seq,
            eta: r.eta,
            minutes,
            timeTextTc: txt.tc,
            timeTextEn: txt.en,
            destEn: r.dest_en,
            destTc: r.dest_tc,
            destSc: r.dest_sc || r.dest_tc,
            direction: r.dir,
            route: r.route,
            operator: 'CTB',
            remarkEn: r.rmk_en || undefined,
            remarkTc: r.rmk_tc || undefined,
            remarkSc: r.rmk_sc || undefined,
            dataTimestamp: r.data_timestamp,
          };
        });
        return {
          stop,
          route,
          mode: 'CTB',
          generatedAt: res.generated_timestamp ?? new Date().toISOString(),
          etas,
        };
      }

      // Stop-centric CTB ETA: query known routes at this stop
      const routesAtStop = Array.from(this.ctbStopRoutesMap.get(stopId) ?? []).slice(0, 8);
      const batchResults = await Promise.allSettled(
        routesAtStop.map((r) => this.getEta({ mode: 'CTB', stopId, route: r })),
      );
      const combined: EtaItem[] = [];
      for (const r of batchResults) {
        if (r.status === 'fulfilled') combined.push(...r.value.etas);
      }
      return {
        stop,
        mode: 'CTB',
        generatedAt: new Date().toISOString(),
        etas: combined,
      };
    }

    if (mode === 'MTR') {
      const station = MTR_STATIONS[stopId];
      const stop: UnifiedStop | null = station
        ? {
            id: `MTR:${station.code}`,
            stopId: station.code,
            mode: 'MTR',
            nameEn: station.nameEn,
            nameTc: station.nameTc,
            nameSc: station.nameSc,
            lat: station.lat,
            lng: station.lng,
            lines: station.lines,
            lineCode: lineCode || station.lines[0],
          }
        : null;

      const linesToQuery = lineCode
        ? [lineCode]
        : route && MTR_LINE_MAP.has(route)
          ? [route]
          : station?.lines ?? [];

      const byDirection: Record<string, EtaItem[]> = {};
      const allEtas: EtaItem[] = [];
      let isDelayed = false;
      let generatedAt = new Date().toISOString();

      await Promise.all(
        linesToQuery.map(async (lc) => {
          try {
            const res = await fetchJson<{
              status: number;
              isdelay?: string;
              curr_time?: string;
              data?: Record<
                string,
                {
                  UP?: { seq: string; dest: string; plat: string; time: string; ttnt: string; valid: string }[];
                  DOWN?: { seq: string; dest: string; plat: string; time: string; ttnt: string; valid: string }[];
                }
              >;
            }>(
              `https://rt.data.gov.hk/v1/transport/mtr/getSchedule.php?line=${encodeURIComponent(lc)}&sta=${encodeURIComponent(stopId)}`,
              10000,
            );
            if (res.isdelay === 'Y') isDelayed = true;
            if (res.curr_time) generatedAt = res.curr_time;
            const entry = res.data?.[`${lc}-${stopId}`];
            const lineMeta = MTR_LINE_MAP.get(lc);
            if (!entry) return;

            for (const dir of ['UP', 'DOWN'] as const) {
              const trains = entry[dir] ?? [];
              const mapped: EtaItem[] = trains.map((t) => {
                const destMeta = MTR_STATIONS[t.dest];
                const mins = Number.isFinite(Number(t.ttnt)) ? Number(t.ttnt) : null;
                const timeShort = t.time?.slice(11, 16) ?? '';
                return {
                  etaSeq: Number(t.seq) || 1,
                  eta: t.time ? `${t.time.replace(' ', 'T')}+08:00` : null,
                  minutes: mins,
                  timeTextTc:
                    mins === 0 ? '即將抵達' : mins !== null ? `${mins} 分鐘 (${timeShort})` : t.time || '-',
                  timeTextEn:
                    mins === 0 ? 'Arriving' : mins !== null ? `${mins} min (${timeShort})` : t.time || '-',
                  destEn: destMeta?.nameEn ?? t.dest,
                  destTc: destMeta?.nameTc ?? t.dest,
                  destSc: destMeta?.nameSc ?? destMeta?.nameTc ?? t.dest,
                  platform: t.plat,
                  direction: dir,
                  route: lc,
                  operator: lineMeta?.nameTc ?? lc,
                  isDelayed: res.isdelay === 'Y',
                };
              });
              const dirKey = `${lc} · ${dir === 'UP' ? lineMeta?.upLabelTc ?? '上行' : lineMeta?.downLabelTc ?? '下行'}`;
              if (mapped.length > 0) {
                byDirection[dirKey] = mapped;
                allEtas.push(...mapped);
              }
            }
          } catch (err) {
            console.warn(`[MTR ETA] ${lc}-${stopId} failed:`, (err as Error).message);
          }
        }),
      );

      return {
        stop,
        route: linesToQuery[0],
        mode: 'MTR',
        generatedAt,
        isDelayed,
        etas: allEtas,
        byDirection,
      };
    }

    if (mode === 'LRT') {
      const st = LRT_STOPS[stopId];
      const stop: UnifiedStop | null = st
        ? {
            id: `LRT:${st.stopId}`,
            stopId: st.stopId,
            mode: 'LRT',
            nameEn: st.nameEn,
            nameTc: st.nameTc,
            nameSc: st.nameSc,
            lat: st.lat,
            lng: st.lng,
          }
        : null;

      const res = await fetchJson<{
        system_time?: string;
        platform_list?: {
          platform_id: number;
          route_list?: {
            route_no: string;
            dest_ch: string;
            dest_en: string;
            time_ch: string;
            time_en: string;
            train_length?: number;
          }[];
        }[];
      }>(`https://rt.data.gov.hk/v1/transport/mtr/lrt/getSchedule?station_id=${encodeURIComponent(stopId)}&with_special=1`, 10000);

      const etas: EtaItem[] = [];
      const byDirection: Record<string, EtaItem[]> = {};
      for (const plat of res.platform_list ?? []) {
        const list: EtaItem[] = [];
        let seq = 1;
        for (const r of plat.route_list ?? []) {
          if (route && r.route_no !== route) continue;
          const numMatch = r.time_en?.match(/\d+/);
          const mins =
            r.time_en?.toLowerCase().includes('arriving') || r.time_ch?.includes('即將')
              ? 0
              : numMatch
                ? Number(numMatch[0])
                : null;
          const item: EtaItem = {
            etaSeq: seq++,
            eta: null,
            minutes: mins,
            timeTextTc: r.time_ch || '-',
            timeTextEn: r.time_en || '-',
            destEn: r.dest_en,
            destTc: r.dest_ch,
            destSc: r.dest_ch,
            platform: String(plat.platform_id),
            trainLength: r.train_length,
            route: r.route_no,
            operator: 'LRT',
          };
          list.push(item);
          etas.push(item);
        }
        if (list.length > 0) {
          byDirection[`${plat.platform_id} 號月台`] = list;
        }
      }

      return {
        stop,
        route,
        mode: 'LRT',
        generatedAt: res.system_time ?? new Date().toISOString(),
        etas,
        byDirection,
      };
    }

    if (mode === 'GMB') {
      const url =
        routeId && bound && stopSeq
          ? `https://data.etagmb.gov.hk/eta/route-stop/${encodeURIComponent(routeId)}/${encodeURIComponent(bound)}/${encodeURIComponent(stopSeq)}`
          : `https://data.etagmb.gov.hk/eta/stop/${encodeURIComponent(stopId)}`;

      const res = await fetchJson<{
        generated_timestamp: string;
        data:
          | {
              enabled: boolean;
              eta?: { eta_seq: number; diff: number; timestamp: string; remarks_tc?: string; remarks_en?: string }[];
            }
          | {
              route_id: number;
              route_seq: number;
              enabled: boolean;
              eta?: { eta_seq: number; diff: number; timestamp: string; remarks_tc?: string; remarks_en?: string }[];
            }[];
      }>(url, 10000);

      const etas: EtaItem[] = [];
      const pushList = (
        arr: { eta_seq: number; diff: number; timestamp: string; remarks_tc?: string; remarks_en?: string }[] | undefined,
        rLabel?: string,
      ) => {
        for (const item of arr ?? []) {
          const mins = typeof item.diff === 'number' ? Math.max(0, item.diff) : computeMinutesFromIso(item.timestamp);
          const txt = formatMinutesText(mins, item.timestamp);
          etas.push({
            etaSeq: item.eta_seq,
            eta: item.timestamp,
            minutes: mins,
            timeTextTc: txt.tc,
            timeTextEn: txt.en,
            destEn: route ? `GMB ${route}` : rLabel ?? 'Green Minibus',
            destTc: route ? `專線小巴 ${route}` : rLabel ?? '專線小巴',
            destSc: route ? `专线小巴 ${route}` : rLabel ?? '专线小巴',
            route: route ?? rLabel,
            operator: 'GMB',
            remarkTc: item.remarks_tc || undefined,
            remarkEn: item.remarks_en || undefined,
          });
        }
      };

      if (Array.isArray(res.data)) {
        for (const entry of res.data) {
          pushList(entry.eta, String(entry.route_id));
        }
      } else if (res.data) {
        pushList(res.data.eta, route);
      }

      return {
        stop: null,
        route,
        mode: 'GMB',
        generatedAt: res.generated_timestamp ?? new Date().toISOString(),
        etas,
      };
    }

    if (mode === 'FERRY') {
      const fRouteId = routeId || '2';
      const dir = bound === 'inbound' ? 'inbound' : 'outbound';
      const fMeta = HKKF_ROUTES.find((r) => String(r.routeId) === fRouteId);
      const res = await fetchJson<{
        generated_timestamp: string;
        data: { route_id: number; direction: string; date: string; session_time: string; ETA: string }[];
      }>(`https://www.hkkfeta.com/opendata/eta/${encodeURIComponent(fRouteId)}/${encodeURIComponent(dir)}`, 10000);

      const destTc = fMeta ? (dir === 'outbound' ? fMeta.destTc : fMeta.origTc) : '渡輪目的地';
      const destEn = fMeta ? (dir === 'outbound' ? fMeta.destEn : fMeta.origEn) : 'Ferry Destination';

      const etas: EtaItem[] = (res.data ?? []).map((item, idx) => {
        const mins = computeMinutesFromIso(item.ETA);
        const txt = formatMinutesText(mins, item.ETA);
        return {
          etaSeq: idx + 1,
          eta: item.ETA,
          minutes: mins,
          timeTextTc: txt.tc,
          timeTextEn: txt.en,
          destTc,
          destSc: destTc,
          destEn,
          route: `HKKF-${fRouteId}`,
          operator: 'HKKF',
          remarkTc: item.session_time ? `開船時間 ${item.session_time.slice(0, 5)}` : undefined,
          remarkEn: item.session_time ? `Departure ${item.session_time.slice(0, 5)}` : undefined,
        };
      });

      const pier = HKKF_PIERS[Number(stopId)];
      return {
        stop: pier
          ? {
              id: `FERRY:${pier.pierId}`,
              stopId: String(pier.pierId),
              mode: 'FERRY',
              nameEn: pier.nameEn,
              nameTc: pier.nameTc,
              nameSc: pier.nameSc,
              lat: pier.lat,
              lng: pier.lng,
            }
          : null,
        route: fRouteId,
        mode: 'FERRY',
        generatedAt: res.generated_timestamp ?? new Date().toISOString(),
        etas,
      };
    }

    throw new Error(`Unsupported mode: ${mode}`);
  }
}

export const transitDataService = new TransitDataService();
