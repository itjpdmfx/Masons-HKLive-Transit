import type {
  PedestrianCrossingKind,
  PedestrianCrossingPoint,
  WalkRouteResponse,
  WalkRouteStep,
} from '../../shared/types.js';
import { haversineMeters } from '../utils/textNormalize.js';

const METERS_PER_DEG_LAT = 111320;

function metersPerDegLng(lat: number): number {
  return 111320 * Math.cos((lat * Math.PI) / 180);
}

function calcBearingDeg(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const toDeg = (r: number) => (r * 180) / Math.PI;
  const phi1 = toRad(lat1);
  const phi2 = toRad(lat2);
  const dLam = toRad(lng2 - lng1);
  const y = Math.sin(dLam) * Math.cos(phi2);
  const x = Math.cos(phi1) * Math.sin(phi2) - Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLam);
  return (Math.round(toDeg(Math.atan2(y, x))) + 360) % 360;
}

interface RawOsmCrossingNode {
  id: number;
  lat: number;
  lon: number;
  tags?: Record<string, string>;
}

// 30-minute in-memory spatial tile cache (~550m grid cells) so repeated walks in HK districts resolve in 0ms
const crossingTileCache = new Map<string, { expiresAt: number; nodes: RawOsmCrossingNode[] }>();

async function fetchOsmCrossingsNearPolyline(
  coords: [number, number][],
): Promise<RawOsmCrossingNode[]> {
  if (coords.length < 2) return [];
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLng = Infinity;
  let maxLng = -Infinity;
  for (const [lat, lng] of coords) {
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
    if (lng < minLng) minLng = lng;
    if (lng > maxLng) maxLng = lng;
  }

  // Skip Overpass if route spans > ~2.8 km to keep API response fast
  if (maxLat - minLat > 0.026 || maxLng - minLng > 0.026) return [];

  // Quantize to 0.004° (~440m) bounding box for high cache hit rate
  const qMinLat = (Math.floor((minLat - 0.0004) / 0.004) * 0.004).toFixed(4);
  const qMinLng = (Math.floor((minLng - 0.0004) / 0.004) * 0.004).toFixed(4);
  const qMaxLat = (Math.ceil((maxLat + 0.0004) / 0.004) * 0.004).toFixed(4);
  const qMaxLng = (Math.ceil((maxLng + 0.0004) / 0.004) * 0.004).toFixed(4);
  const cacheKey = `${qMinLat},${qMinLng},${qMaxLat},${qMaxLng}`;

  const cached = crossingTileCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.nodes;
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2000);
    const query = `[out:json][timeout:3];node["highway"~"crossing|traffic_signals"](${qMinLat},${qMinLng},${qMaxLat},${qMaxLng});out body;`;
    const res = await fetch(
      `https://overpass-api.de/api/interpreter?data=${encodeURIComponent(query)}`,
      {
        signal: controller.signal,
        headers: { 'User-Agent': 'HK-Live-Transit-Dashboard/1.0' },
      },
    );
    clearTimeout(timer);
    if (!res.ok) return [];
    const data = (await res.json()) as { elements?: RawOsmCrossingNode[] };
    const nodes = (data.elements ?? []).filter(
      (e) => typeof e.lat === 'number' && typeof e.lon === 'number',
    );
    crossingTileCache.set(cacheKey, { expiresAt: Date.now() + 30 * 60 * 1000, nodes });
    return nodes;
  } catch {
    return [];
  }
}

/** Projects (pLat, pLng) onto the closest segment of `coords`, returning perpendicular distance & cumulative distance along path */
function projectPointOntoPolyline(
  pLat: number,
  pLng: number,
  coords: [number, number][],
): { lat: number; lng: number; perpMeters: number; alongMeters: number } {
  let bestPerp = Infinity;
  let bestLat = coords[0][0];
  let bestLng = coords[0][1];
  let bestAlong = 0;
  let cum = 0;

  for (let i = 0; i < coords.length - 1; i++) {
    const [lat1, lng1] = coords[i];
    const [lat2, lng2] = coords[i + 1];
    const mLng = metersPerDegLng((lat1 + lat2) / 2);
    const ax = (lng1 - pLng) * mLng;
    const ay = (lat1 - pLat) * METERS_PER_DEG_LAT;
    const bx = (lng2 - pLng) * mLng;
    const by = (lat2 - pLat) * METERS_PER_DEG_LAT;
    const dx = bx - ax;
    const dy = by - ay;
    const segLenSq = dx * dx + dy * dy;
    const segLen = Math.sqrt(segLenSq);
    const t = segLenSq > 0.01 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / segLenSq)) : 0;
    const px = ax + dx * t;
    const py = ay + dy * t;
    const perp = Math.hypot(px, py);

    if (perp < bestPerp) {
      bestPerp = perp;
      bestLat = lat1 + (lat2 - lat1) * t;
      bestLng = lng1 + (lng2 - lng1) * t;
      bestAlong = cum + segLen * t;
    }
    cum += segLen;
  }

  return { lat: bestLat, lng: bestLng, perpMeters: bestPerp, alongMeters: bestAlong };
}

interface OsrmFootStep {
  distance: number;
  duration?: number;
  name?: string;
  maneuver?: {
    type?: string;
    modifier?: string;
    bearing_before?: number;
    bearing_after?: number;
    location?: [number, number];
  };
  geometry?: { coordinates: [number, number][] };
}

function classifyStepFacility(name: string): 'footbridge' | 'subway' | null {
  if (/天橋|footbridge|pedestrian bridge/i.test(name)) return 'footbridge';
  if (/行人隧道|隧道|subway|underpass/i.test(name)) return 'subway';
  return null;
}

function formatPedestrianStepInstruction(
  type?: string,
  modifier?: string,
  name?: string,
  kind?: WalkRouteStep['kind'],
  crossedRoad?: string,
): string {
  if (type === 'arrive' || kind === 'arrive') return '抵達目的地 / 上車位置';
  if (kind === 'footbridge') return `經行人天橋${name ? `（${name}）` : ''}通行`;
  if (kind === 'subway') return `經行人隧道${name ? `（${name}）` : ''}通行`;
  if (kind === 'crossing') {
    return crossedRoad
      ? `經交通燈 / 行人過路處橫過 ${crossedRoad}`
      : '經交通燈 / 行人過路處橫過馬路';
  }
  if (type === 'depart') {
    return name ? `沿 ${name} 行人路開始步行` : '沿行人路開始步行';
  }
  const modMap: Record<string, string> = {
    left: '左轉',
    'slight left': '靠左前方',
    'sharp left': '向左轉',
    right: '右轉',
    'slight right': '靠右前方',
    'sharp right': '向右轉',
    straight: '直行',
    uturn: '掉頭',
  };
  const turn = (modifier && modMap[modifier]) || '繼續前行';
  return name ? `${turn}沿 ${name} 行人路前行` : `${turn}沿行人通道前行`;
}

export async function computePedestrianWalkRoute(
  fromLat: number,
  fromLng: number,
  toLat: number,
  toLng: number,
): Promise<WalkRouteResponse> {
  const directDist = haversineMeters(fromLat, fromLng, toLat, toLng);
  const bearingDeg = calcBearingDeg(fromLat, fromLng, toLat, toLng);

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5200);
    const url = `https://routing.openstreetmap.de/routed-foot/route/v1/foot/${fromLng.toFixed(6)},${fromLat.toFixed(6)};${toLng.toFixed(6)},${toLat.toFixed(6)}?overview=full&geometries=geojson&steps=true`;
    const osrmRes = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': 'HK-Live-Transit-Dashboard/1.0' },
    });
    clearTimeout(timer);

    if (osrmRes.ok) {
      const json = (await osrmRes.json()) as {
        routes?: {
          distance: number;
          duration: number;
          geometry?: { coordinates: [number, number][] };
          legs?: { steps?: OsrmFootStep[] }[];
        }[];
      };

      const best = json.routes?.[0];
      // Generous pedestrian detour allowance so HK sidewalk routes via legal signalized traffic lights & footbridges are ALWAYS kept!
      const maxAllowedPedestrianDist = Math.max(directDist * 6, directDist + 1600);

      if (best?.geometry?.coordinates?.length && best.distance <= maxAllowedPedestrianDist) {
        const coords: [number, number][] = best.geometry.coordinates.map(([lng, lat]) => [lat, lng]);
        const rawSteps = best.legs?.[0]?.steps ?? [];

        // Fetch real OSM traffic_signals / crossing nodes along the pedestrian polyline
        const osmNodes = await fetchOsmCrossingsNearPolyline(coords);

        const crossings: PedestrianCrossingPoint[] = [];

        // 1. Snap real OSM traffic_signals & zebra crossing nodes onto our pedestrian walkway polyline
        for (const node of osmNodes) {
          const proj = projectPointOntoPolyline(node.lat, node.lon, coords);
          // Must lie directly on or beside the walked footpath/crosswalk (<= 13.5m)
          if (proj.perpMeters > 13.5) continue;

          const tags = node.tags ?? {};
          const isSignal =
            tags.highway === 'traffic_signals' ||
            tags.crossing === 'traffic_signals' ||
            Boolean(tags.traffic_signals);
          const isZebra =
            tags.crossing === 'zebra' || tags.road_marking === 'zebra' || tags['crossing:markings'] === 'zebra';
          const kind: PedestrianCrossingKind = isSignal
            ? 'traffic_signals'
            : isZebra
              ? 'zebra'
              : 'crossing';

          crossings.push({
            id: `osm-${node.id}`,
            lat: proj.lat,
            lng: proj.lng,
            distanceFromStartMeters: Math.round(proj.alongMeters),
            kind,
            signalRef: tags['traffic_signals:ref'] || tags.ref,
            audibleSignal: tags['traffic_signals:sound'] === 'yes',
            tactilePaving: tags.tactile_paving === 'yes',
          });
        }

        // Sort & merge curb-pair nodes within 20m along the footpath (keeping traffic_signals priority & rich tags)
        crossings.sort((a, b) => a.distanceFromStartMeters - b.distanceFromStartMeters);
        const mergedCrossings: PedestrianCrossingPoint[] = [];
        for (const c of crossings) {
          const prev = mergedCrossings[mergedCrossings.length - 1];
          if (prev && Math.abs(c.distanceFromStartMeters - prev.distanceFromStartMeters) <= 20) {
            if (c.kind === 'traffic_signals') prev.kind = 'traffic_signals';
            prev.signalRef = prev.signalRef || c.signalRef;
            prev.audibleSignal = prev.audibleSignal || c.audibleSignal;
            prev.tactilePaving = prev.tactilePaving || c.tactilePaving;
            // Midpoint between the two curbs sits right in the middle of the crosswalk
            prev.lat = (prev.lat + c.lat) / 2;
            prev.lng = (prev.lng + c.lng) / 2;
          } else {
            mergedCrossings.push({ ...c });
          }
        }

        // 2. Analyze OSRM pedestrian steps to enrich road names AND deterministically catch any crossing/footbridge/subway
        const steps: WalkRouteStep[] = [];
        let stepCumDist = 0;

        for (let i = 0; i < rawSteps.length; i++) {
          const s = rawSteps[i];
          const prevName = i > 0 ? (rawSteps[i - 1]?.name || '').trim() : '';
          const nextName = i + 1 < rawSteps.length ? (rawSteps[i + 1]?.name || '').trim() : '';
          const curName = (s.name || '').trim();
          const mType = s.maneuver?.type;

          const facility = classifyStepFacility(curName);

          // Unnamed 4m..45m perpendicular connector between named streets = road crosswalk!
          const bBefore = s.maneuver?.bearing_before;
          const bAfter = s.maneuver?.bearing_after;
          const turnAngle =
            typeof bBefore === 'number' && typeof bAfter === 'number'
              ? Math.abs((((bAfter - bBefore) % 360) + 540) % 360 - 180)
              : 0;
          const isUnnamedCrosswalk =
            !curName &&
            mType !== 'arrive' &&
            s.distance >= 4 &&
            s.distance <= 45 &&
            (Boolean(prevName) || Boolean(nextName)) &&
            (turnAngle >= 38 || prevName === nextName);

          const stepMidAlong = stepCumDist + s.distance / 2;
          const crossedRoad = prevName || nextName || undefined;

          // Match or synthesize crossing marker along this step
          const nearbyOsm = mergedCrossings.find(
            (c) => Math.abs(c.distanceFromStartMeters - stepMidAlong) <= Math.max(24, s.distance),
          );
          if (nearbyOsm && crossedRoad && !nearbyOsm.roadName) {
            nearbyOsm.roadName = crossedRoad;
          } else if (!nearbyOsm && (isUnnamedCrosswalk || facility)) {
            const stepCoords = s.geometry?.coordinates ?? [];
            const midCoord =
              stepCoords.length > 0
                ? stepCoords[Math.floor(stepCoords.length / 2)]
                : s.maneuver?.location;
            if (midCoord) {
              mergedCrossings.push({
                id: `step-${i}`,
                lat: midCoord[1],
                lng: midCoord[0],
                distanceFromStartMeters: Math.round(stepMidAlong),
                kind: facility ?? 'traffic_signals',
                roadName: curName || crossedRoad,
              });
            }
          }

          let stepKind: WalkRouteStep['kind'] = 'sidewalk';
          if (mType === 'arrive') stepKind = 'arrive';
          else if (facility) stepKind = facility;
          else if (isUnnamedCrosswalk || (nearbyOsm && s.distance <= 45)) stepKind = 'crossing';

          if (s.distance >= 4 || mType === 'arrive') {
            const loc = s.maneuver?.location;
            steps.push({
              instruction: formatPedestrianStepInstruction(
                mType,
                s.maneuver?.modifier,
                curName,
                stepKind,
                crossedRoad,
              ),
              distanceMeters: Math.round(s.distance),
              name: curName || crossedRoad || '',
              kind: stepKind,
              location: loc ? [loc[1], loc[0]] : undefined,
            });
          }

          stepCumDist += s.distance;
        }

        // Fill in roadName on any remaining OSM crossings from nearest named step
        mergedCrossings.sort((a, b) => a.distanceFromStartMeters - b.distanceFromStartMeters);
        for (const c of mergedCrossings) {
          if (!c.roadName) {
            const namedStep = steps.find((st) => st.name);
            if (namedStep?.name) c.roadName = namedStep.name;
          }
        }

        // Realistic Hong Kong pedestrian speed ~72m/min including traffic-light wait (~18s per signalized crossing)
        const signalCount = mergedCrossings.filter((c) => c.kind === 'traffic_signals').length;
        const walkMins = Math.max(1, Math.round(best.distance / 75 + signalCount * 0.3));

        return {
          from: { lat: fromLat, lng: fromLng },
          to: { lat: toLat, lng: toLng },
          distanceMeters: Math.round(best.distance),
          durationMinutes: walkMins,
          bearingDeg,
          coordinates: coords,
          source: 'osrm-foot',
          steps: steps.slice(0, 16),
          crossings: mergedCrossings,
        };
      }
    }
  } catch {
    // Graceful direct-line fallback
  }

  const walkMins = Math.max(1, Math.round((directDist * 1.2) / 75));
  return {
    from: { lat: fromLat, lng: fromLng },
    to: { lat: toLat, lng: toLng },
    distanceMeters: Math.round(directDist),
    durationMinutes: walkMins,
    bearingDeg,
    coordinates: [
      [fromLat, fromLng],
      [toLat, toLng],
    ],
    source: 'direct-line',
    steps: [
      {
        instruction: '請沿行人路及交通燈過路處前往目的地',
        distanceMeters: Math.round(directDist),
        name: '',
        kind: 'sidewalk',
      },
    ],
    crossings: [],
  };
}
