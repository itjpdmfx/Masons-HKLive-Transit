import type { UnifiedRoute, UnifiedStop } from '../../shared/types.js';

export interface HkkfPier {
  pierId: number;
  nameEn: string;
  nameTc: string;
  nameSc: string;
  lat: number;
  lng: number;
}

export interface HkkfRouteMeta {
  routeId: number;
  code: string;
  fromPierId: number;
  toPierId: number;
  origEn: string;
  origTc: string;
  origSc: string;
  destEn: string;
  destTc: string;
  destSc: string;
  fare: string;
  waypointsOutbound: [number, number][];
}

export const HKKF_PIERS: Record<number, HkkfPier> = {
  1: {
    pierId: 1,
    nameEn: 'Central Pier 4',
    nameTc: '中環四號碼頭',
    nameSc: '中环四号码头',
    lat: 22.28735,
    lng: 114.15978,
  },
  2: {
    pierId: 2,
    nameEn: 'Central Pier 6',
    nameTc: '中環六號碼頭',
    nameSc: '中环六号码头',
    lat: 22.28695,
    lng: 114.16125,
  },
  3: {
    pierId: 3,
    nameEn: 'Yung Shue Wan Pier',
    nameTc: '榕樹灣渡輪碼頭',
    nameSc: '榕树湾渡轮码头',
    lat: 22.22652,
    lng: 114.109105,
  },
  4: {
    pierId: 4,
    nameEn: 'Peng Chau Pier',
    nameTc: '坪洲渡輪碼頭',
    nameSc: '坪洲渡轮码头',
    lat: 22.28564,
    lng: 114.03857,
  },
  5: {
    pierId: 5,
    nameEn: 'Sok Kwu Wan Pier',
    nameTc: '索罟灣渡輪碼頭',
    nameSc: '索罟湾渡轮码头',
    lat: 22.20554,
    lng: 114.13215,
  },
  6: {
    pierId: 6,
    nameEn: 'Hei Ling Chau Pier',
    nameTc: '喜靈洲渡輪碼頭',
    nameSc: '喜灵洲渡轮码头',
    lat: 22.25722,
    lng: 114.02793,
  },
};

export const HKKF_ROUTES: HkkfRouteMeta[] = [
  {
    routeId: 1,
    code: 'F1',
    fromPierId: 1,
    toPierId: 5,
    origEn: 'Central Pier 4',
    origTc: '中環四號碼頭',
    origSc: '中环四号码头',
    destEn: 'Sok Kwu Wan',
    destTc: '索罟灣',
    destSc: '索罟湾',
    fare: 'HK$27.5 - $38.7',
    waypointsOutbound: [
      [22.28735, 114.15978],
      [22.2905, 114.142],
      [22.285, 114.118],
      [22.264, 114.114],
      [22.238, 114.122],
      [22.215, 114.136],
      [22.20554, 114.13215],
    ],
  },
  {
    routeId: 2,
    code: 'F2',
    fromPierId: 1,
    toPierId: 3,
    origEn: 'Central Pier 4',
    origTc: '中環四號碼頭',
    origSc: '中环四号码头',
    destEn: 'Yung Shue Wan',
    destTc: '榕樹灣',
    destSc: '榕树湾',
    fare: 'HK$22.1 - $30.8',
    waypointsOutbound: [
      [22.28735, 114.15978],
      [22.2905, 114.142],
      [22.283, 114.116],
      [22.262, 114.104],
      [22.241, 114.103],
      [22.22652, 114.109105],
    ],
  },
  {
    routeId: 3,
    code: 'F3',
    fromPierId: 2,
    toPierId: 4,
    origEn: 'Central Pier 6',
    origTc: '中環六號碼頭',
    origSc: '中环六号码头',
    destEn: 'Peng Chau',
    destTc: '坪洲',
    destSc: '坪洲',
    fare: 'HK$19.8 - $46.9',
    waypointsOutbound: [
      [22.28695, 114.16125],
      [22.292, 114.135],
      [22.292, 114.1],
      [22.289, 114.065],
      [22.28564, 114.03857],
    ],
  },
  {
    routeId: 4,
    code: 'F4',
    fromPierId: 4,
    toPierId: 6,
    origEn: 'Peng Chau',
    origTc: '坪洲',
    origSc: '坪洲',
    destEn: 'Hei Ling Chau',
    destTc: '喜靈洲',
    destSc: '喜灵洲',
    fare: 'HK$19.8',
    waypointsOutbound: [
      [22.28564, 114.03857],
      [22.273, 114.032],
      [22.25722, 114.02793],
    ],
  },
];

export function getHkkfUnifiedRoutes(): UnifiedRoute[] {
  const out: UnifiedRoute[] = [];
  for (const r of HKKF_ROUTES) {
    out.push({
      id: `FERRY:${r.routeId}:outbound`,
      mode: 'FERRY',
      operator: 'HKKF',
      route: `${r.origTc.replace('渡輪碼頭', '').replace('四號碼頭', '').replace('六號碼頭', '')}↔${r.destTc}`,
      bound: 'outbound',
      routeId: String(r.routeId),
      origEn: r.origEn,
      origTc: r.origTc,
      origSc: r.origSc,
      destEn: r.destEn,
      destTc: r.destTc,
      destSc: r.destSc,
      color: '#0284C7',
      fare: r.fare,
      description: `港九小輪 Route ${r.routeId}`,
    });
    out.push({
      id: `FERRY:${r.routeId}:inbound`,
      mode: 'FERRY',
      operator: 'HKKF',
      route: `${r.destTc}↔${r.origTc.replace('渡輪碼頭', '').replace('四號碼頭', '').replace('六號碼頭', '')}`,
      bound: 'inbound',
      routeId: String(r.routeId),
      origEn: r.destEn,
      origTc: r.destTc,
      origSc: r.destSc,
      destEn: r.origEn,
      destTc: r.origTc,
      destSc: r.origSc,
      color: '#0284C7',
      fare: r.fare,
      description: `港九小輪 Route ${r.routeId}`,
    });
  }
  return out;
}

export function getHkkfUnifiedStops(): UnifiedStop[] {
  return Object.values(HKKF_PIERS).map((p) => ({
    id: `FERRY:${p.pierId}`,
    stopId: String(p.pierId),
    mode: 'FERRY',
    nameEn: p.nameEn,
    nameTc: p.nameTc,
    nameSc: p.nameSc,
    lat: p.lat,
    lng: p.lng,
    lines: HKKF_ROUTES.filter((r) => r.fromPierId === p.pierId || r.toPierId === p.pierId).map(
      (r) => String(r.routeId),
    ),
  }));
}
