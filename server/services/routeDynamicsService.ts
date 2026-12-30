import type {
  EtaItem,
  LiveRouteVehicle,
  RouteDetailResponse,
  RouteLiveDynamicsResponse,
  RouteSegmentTraffic,
  TrafficDetectorPoint,
  TrafficLevel,
  UnifiedStop,
} from '../../shared/types.js';
import { transitDataService } from './transitDataService.js';
import { roadTrafficService } from './roadTrafficService.js';
import { haversineMeters } from '../utils/textNormalize.js';

interface CachedDynamics {
  ts: number;
  data: RouteLiveDynamicsResponse;
}

function polylineDistanceMeters(coords: [number, number][]): number {
  let total = 0;
  for (let i = 1; i < coords.length; i++) {
    total += haversineMeters(coords[i - 1][0], coords[i - 1][1], coords[i][0], coords[i][1]);
  }
  return Math.max(total, 50);
}

function interpolateAlongPolyline(coords: [number, number][], ratio: number): [number, number] {
  if (coords.length === 0) return [22.308, 114.172];
  if (coords.length === 1 || ratio <= 0) return coords[0];
  if (ratio >= 1) return coords[coords.length - 1];

  const totalDist = polylineDistanceMeters(coords);
  const target = totalDist * ratio;
  let acc = 0;
  for (let i = 1; i < coords.length; i++) {
    const seg = haversineMeters(coords[i - 1][0], coords[i - 1][1], coords[i][0], coords[i][1]);
    if (acc + seg >= target && seg > 0) {
      const t = (target - acc) / seg;
      return [
        coords[i - 1][0] + (coords[i][0] - coords[i - 1][0]) * t,
        coords[i - 1][1] + (coords[i][1] - coords[i - 1][1]) * t,
      ];
    }
    acc += seg;
  }
  return coords[coords.length - 1];
}

function mapStopsToGeometryIndices(geometry: [number, number][], stops: UnifiedStop[]): number[] {
  if (geometry.length < 2 || stops.length === 0) {
    return stops.map((_, idx) => idx);
  }
  const indices: number[] = [];
  let cursor = 0;
  const maxIdx = geometry.length - 1;

  for (let s = 0; s < stops.length; s++) {
    const stop = stops[s];
    // Search forward from cursor within a generous lookahead window so loop/overlapping routes stay monotonic
    const lookaheadLimit =
      s === stops.length - 1
        ? maxIdx
        : Math.min(maxIdx, cursor + Math.max(25, Math.ceil(geometry.length / Math.max(stops.length - 1, 1)) * 4));

    let bestIdx = cursor;
    let bestDist = Infinity;
    for (let g = cursor; g <= lookaheadLimit; g++) {
      const d = haversineMeters(stop.lat, stop.lng, geometry[g][0], geometry[g][1]);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = g;
      }
    }
    indices.push(bestIdx);
    cursor = bestIdx;
  }
  return indices;
}

function classifyRoadSpeed(speedKmh: number): TrafficLevel {
  if (speedKmh >= 38) return 'smooth';
  if (speedKmh >= 22) return 'moderate';
  return 'congested';
}

function matchDetectorsToSegment(
  segCoords: [number, number][],
  detectors: TrafficDetectorPoint[],
): { speedKmh: number; source: 'detector' | 'district'; detectorName?: string } {
  const validDetectors = detectors.filter((d) => d.speedKmh !== null && d.speedKmh > 0);
  if (validDetectors.length === 0) {
    return { speedKmh: 34, source: 'district' };
  }

  // Pick sample points along the segment (midpoint + endpoints for longer highway spans)
  const mid = segCoords[Math.floor(segCoords.length / 2)] ?? segCoords[0];
  const samples =
    segCoords.length >= 4
      ? [segCoords[0], mid, segCoords[segCoords.length - 1]]
      : [mid];

  const closeHits: { det: TrafficDetectorPoint; dist: number }[] = [];
  const districtHits: { det: TrafficDetectorPoint; dist: number }[] = [];

  for (const det of validDetectors) {
    let minD = Infinity;
    for (const pt of samples) {
      // Quick bbox skip (~0.035 deg ~ 3.8km)
      if (Math.abs(det.lat - pt[0]) > 0.035 || Math.abs(det.lng - pt[1]) > 0.035) continue;
      const d = haversineMeters(pt[0], pt[1], det.lat, det.lng);
      if (d < minD) minD = d;
    }
    if (minD <= 750) {
      closeHits.push({ det, dist: minD });
    } else if (minD <= 3200) {
      districtHits.push({ det, dist: minD });
    }
  }

  if (closeHits.length > 0) {
    closeHits.sort((a, b) => a.dist - b.dist);
    const top = closeHits.slice(0, 3);
    const avg = Math.round(
      top.reduce((sum, x) => sum + (x.det.speedKmh ?? 35), 0) / top.length,
    );
    return {
      speedKmh: Math.max(6, avg),
      source: 'detector',
      detectorName: top[0].det.roadNameTc,
    };
  }

  if (districtHits.length > 0) {
    districtHits.sort((a, b) => a.dist - b.dist);
    const top = districtHits.slice(0, 3);
    // Urban non-arterial streets run slightly slower than nearby expressway detectors
    const rawAvg = top.reduce((sum, x) => sum + (x.det.speedKmh ?? 35), 0) / top.length;
    const urbanAdjusted = Math.round(Math.min(rawAvg * 0.68, 46));
    return {
      speedKmh: Math.max(12, urbanAdjusted),
      source: 'district',
      detectorName: top[0].det.district,
    };
  }

  return { speedKmh: 32, source: 'district' };
}

function selectProbeStopIndices(count: number, maxProbes: number): number[] {
  if (count <= 0) return [];
  if (count <= maxProbes) return Array.from({ length: count }, (_, i) => i);
  const set = new Set<number>([0, count - 1]);
  const step = (count - 1) / (maxProbes - 1);
  for (let i = 1; i < maxProbes - 1; i++) {
    set.add(Math.round(i * step));
  }
  return Array.from(set).sort((a, b) => a - b);
}

interface RawVehicleObs {
  direction: 'FORWARD' | 'REVERSE';
  timePos: number;
  etaMin: number;
  probeIdx: number;
  destTc: string;
  destEn: string;
  platform?: string;
  trainLength?: number;
  isDelayed?: boolean;
}

class RouteDynamicsService {
  private cache = new Map<string, CachedDynamics>();
  private readonly CACHE_TTL_MS = 14000;

  public async getRouteDynamics(routeIdKey: string): Promise<RouteLiveDynamicsResponse> {
    const cached = this.cache.get(routeIdKey);
    if (cached && Date.now() - cached.ts < this.CACHE_TTL_MS) {
      return cached.data;
    }

    const mode = routeIdKey.split(':')[0];
    const isRoadMode = mode === 'KMB' || mode === 'CTB' || mode === 'GMB';

    // Fetch route detail AND live HKTD road detectors in parallel to eliminate serverless waterfall latency!
    const [detail, trafficSummary] = await Promise.all([
      transitDataService.getRouteDetail(routeIdKey),
      isRoadMode ? roadTrafficService.getTrafficSummary().catch(() => null) : Promise.resolve(null),
    ]);

    const data = await this.computeDynamics(detail, trafficSummary?.detectors ?? []);
    this.cache.set(routeIdKey, { ts: Date.now(), data });
    return data;
  }

  private async computeDynamics(
    detail: RouteDetailResponse,
    detectors: TrafficDetectorPoint[],
  ): Promise<RouteLiveDynamicsResponse> {
    const { route, stops, geometry } = detail;
    const isRoadMode = route.mode === 'KMB' || route.mode === 'CTB' || route.mode === 'GMB';
    const isRailMode = route.mode === 'MTR' || route.mode === 'LRT';

    // Build stop-to-stop geometry segments & dynamic travel times
    const fullGeom: [number, number][] =
      geometry.length >= 2 ? geometry : stops.map((s) => [s.lat, s.lng]);
    const stopGeomIndices = mapStopsToGeometryIndices(fullGeom, stops);

    const segments: RouteSegmentTraffic[] = [];
    let detectorCoverageCount = 0;

    // Simultaneously probe live ETAs at up to 6 evenly spaced stops along the route
    const maxProbes = route.mode === 'MTR' ? 7 : route.mode === 'FERRY' ? 1 : 6;
    const probeIndices = selectProbeStopIndices(stops.length, maxProbes);

    const probeResults = await Promise.all(
      probeIndices.map(async (stopIdx) => {
        const st = stops[stopIdx];
        try {
          const etaRes = await transitDataService.getEta({
            mode: route.mode,
            stopId: st.stopId,
            route: route.route,
            bound: route.bound,
            serviceType: route.serviceType,
            routeId: route.routeId,
            stopSeq: String(st.seq ?? stopIdx + 1),
            lineCode: route.mode === 'MTR' ? route.route : st.lineCode,
          });
          return { stopIdx, stop: st, etaRes };
        } catch {
          return { stopIdx, stop: st, etaRes: null };
        }
      }),
    );

    // Check rail service headway & live delay flag from probed ETAs
    let isDelayed = false;
    const headways: number[] = [];
    for (const p of probeResults) {
      if (!p.etaRes) continue;
      if (p.etaRes.isDelayed) isDelayed = true;
      // Group by direction to measure spacing between 1st & 2nd vehicle
      const byDir = new Map<string, number[]>();
      for (const e of p.etaRes.etas) {
        if (e.minutes === null) continue;
        const dirKey = e.direction || 'F';
        if (!byDir.has(dirKey)) byDir.set(dirKey, []);
        byDir.get(dirKey)!.push(e.minutes);
      }
      for (const mins of byDir.values()) {
        mins.sort((a, b) => a - b);
        if (mins.length >= 2) {
          const diff = mins[1] - mins[0];
          if (diff > 0 && diff <= 45) headways.push(diff);
        }
      }
    }

    const medianHeadway =
      headways.length > 0
        ? headways.sort((a, b) => a - b)[Math.floor(headways.length / 2)]
        : null;

    // Determine rail live flow level based on live MTR delay flag & headway
    const railStatus: TrafficLevel = isDelayed
      ? 'congested'
      : medianHeadway !== null && medianHeadway >= 14 && route.route !== 'AEL'
        ? 'congested'
        : medianHeadway !== null && medianHeadway >= 7 && route.route !== 'AEL'
          ? 'moderate'
          : 'smooth';

    for (let i = 0; i < stops.length - 1; i++) {
      const from = stops[i];
      const to = stops[i + 1];
      const gStart = stopGeomIndices[i];
      const gEnd = Math.max(gStart, stopGeomIndices[i + 1]);
      let segCoords = fullGeom.slice(gStart, gEnd + 1);
      if (segCoords.length < 2) {
        segCoords = [
          [from.lat, from.lng],
          [to.lat, to.lng],
        ];
      }
      const distM = polylineDistanceMeters(segCoords);

      if (isRoadMode) {
        const match = matchDetectorsToSegment(segCoords, detectors);
        if (match.source === 'detector') detectorCoverageCount++;
        const status = classifyRoadSpeed(match.speedKmh);

        // Base free-flow bus/GMB running speed vs live road-adjusted running speed
        const freeFlowRunKmh = route.mode === 'GMB' ? 34 : distM > 1400 ? 48 : 30;
        const dwellMin = route.mode === 'GMB' ? 0.25 : 0.38;
        const baseMin = (distM / 1000 / freeFlowRunKmh) * 60 + dwellMin;

        // Effective vehicle speed slows directly when road detector speed drops
        const effectiveRunKmh = Math.max(
          7,
          Math.min(freeFlowRunKmh, match.speedKmh * (distM > 1400 ? 0.85 : 0.72)),
        );
        const estMin = (distM / 1000 / effectiveRunKmh) * 60 + dwellMin;
        const delayMin = Math.max(0, estMin - baseMin);

        segments.push({
          fromSeq: from.seq ?? i + 1,
          toSeq: to.seq ?? i + 2,
          fromStopId: from.stopId,
          toStopId: to.stopId,
          distanceMeters: Math.round(distM),
          speedKmh: match.speedKmh,
          speedSource: match.source,
          detectorName: match.detectorName,
          status,
          baseMinutes: Number(baseMin.toFixed(1)),
          estimatedMinutes: Number(estMin.toFixed(1)),
          delayMinutes: Number(delayMin.toFixed(1)),
          coordinates: segCoords,
        });
      } else if (isRailMode) {
        const isAel = route.route === 'AEL';
        const isLrt = route.mode === 'LRT';
        const baseSpeedKmh = isAel ? 78 : isLrt ? 24 : 44;
        const dwellMin = isAel ? 0.8 : isLrt ? 0.45 : 0.55;
        const baseMin = (distM / 1000 / baseSpeedKmh) * 60 + dwellMin;

        // Slight dynamic delay multiplier if rail service is delayed
        const delayFactor = railStatus === 'congested' ? 1.45 : railStatus === 'moderate' ? 1.12 : 1.0;
        const estMin = baseMin * delayFactor;
        const liveSpeed = Math.round(baseSpeedKmh / delayFactor);

        segments.push({
          fromSeq: from.seq ?? i + 1,
          toSeq: to.seq ?? i + 2,
          fromStopId: from.stopId,
          toStopId: to.stopId,
          distanceMeters: Math.round(distM),
          speedKmh: liveSpeed,
          speedSource: 'rail-live',
          status: railStatus,
          baseMinutes: Number(baseMin.toFixed(1)),
          estimatedMinutes: Number(estMin.toFixed(1)),
          delayMinutes: Number(Math.max(0, estMin - baseMin).toFixed(1)),
          coordinates: segCoords,
        });
      } else {
        // Ferry harbour segment
        const baseSpeedKmh = 26;
        const estMin = (distM / 1000 / baseSpeedKmh) * 60;
        segments.push({
          fromSeq: from.seq ?? i + 1,
          toSeq: to.seq ?? i + 2,
          fromStopId: from.stopId,
          toStopId: to.stopId,
          distanceMeters: Math.round(distM),
          speedKmh: baseSpeedKmh,
          speedSource: 'rail-live',
          status: 'smooth',
          baseMinutes: Number(estMin.toFixed(1)),
          estimatedMinutes: Number(estMin.toFixed(1)),
          delayMinutes: 0,
          coordinates: segCoords,
        });
      }
    }

    // 4. Compute cumulative dynamic times & stop progress ratios (0..1)
    const cumTimeMin: number[] = [0];
    const cumDistM: number[] = [0];
    for (let i = 0; i < segments.length; i++) {
      cumTimeMin.push(cumTimeMin[i] + segments[i].estimatedMinutes);
      cumDistM.push(cumDistM[i] + segments[i].distanceMeters);
    }

    const totalEstimatedMinutes = Math.max(1, cumTimeMin[cumTimeMin.length - 1] ?? 10);
    const totalBaseMinutes = Math.max(
      1,
      segments.reduce((s, seg) => s + seg.baseMinutes, 0),
    );
    const totalDelayMinutes = Number(Math.max(0, totalEstimatedMinutes - totalBaseMinutes).toFixed(1));
    const totalDistM = Math.max(100, cumDistM[cumDistM.length - 1] ?? 1000);

    // 5. Extract all active vehicles along the route from probed official ETAs
    const rawObs: RawVehicleObs[] = [];

    for (const p of probeResults) {
      if (!p.etaRes) continue;
      const stopTime = cumTimeMin[p.stopIdx] ?? 0;

      for (const eta of p.etaRes.etas) {
        if (eta.minutes === null || eta.minutes > 45) continue;

        if (route.mode === 'MTR') {
          const isReverse = eta.direction === 'DOWN';
          const timePos = isReverse ? stopTime + eta.minutes : stopTime - eta.minutes;
          if (timePos < -1.5 || timePos > totalEstimatedMinutes + 1.5) continue;
          rawObs.push({
            direction: isReverse ? 'REVERSE' : 'FORWARD',
            timePos: Math.min(Math.max(timePos, 0.05), totalEstimatedMinutes - 0.05),
            etaMin: eta.minutes,
            probeIdx: p.stopIdx,
            destTc: eta.destTc,
            destEn: eta.destEn,
            platform: eta.platform,
            isDelayed: eta.isDelayed,
          });
        } else {
          // Bus / GMB / LRT / Ferry forward along this direction's stops
          const timePos = stopTime - eta.minutes;
          // Allow vehicles just about to depart origin (within 2 min) or en-route between stops
          if (timePos < -2.0 || timePos > totalEstimatedMinutes + 0.5) continue;
          rawObs.push({
            direction: 'FORWARD',
            timePos: Math.min(Math.max(timePos, 0.02), totalEstimatedMinutes - 0.05),
            etaMin: eta.minutes,
            probeIdx: p.stopIdx,
            destTc: eta.destTc || route.destTc,
            destEn: eta.destEn || route.destEn,
            platform: eta.platform,
            trainLength: eta.trainLength,
            isDelayed: eta.isDelayed,
          });
        }
      }
    }

    // Deduplicate physical vehicles per direction by grouping observations with close timePos
    const vehicles: LiveRouteVehicle[] = [];
    for (const dir of ['FORWARD', 'REVERSE'] as const) {
      const dirObs = rawObs
        .filter((o) => o.direction === dir)
        .sort((a, b) => a.timePos - b.timePos);

      const clusters: RawVehicleObs[][] = [];
      const mergeWindowMin = route.mode === 'MTR' ? 1.45 : 1.75;

      for (const obs of dirObs) {
        const lastCluster = clusters[clusters.length - 1];
        if (lastCluster && Math.abs(obs.timePos - lastCluster[lastCluster.length - 1].timePos) <= mergeWindowMin) {
          lastCluster.push(obs);
        } else {
          clusters.push([obs]);
        }
      }

      clusters.forEach((cluster, idx) => {
        // Choose observation with smallest ETA (closest live downstream sensor!)
        cluster.sort((a, b) => a.etaMin - b.etaMin);
        const best = cluster[0];

        // Locate segment where this vehicle currently sits
        let segIdx = 0;
        for (let i = 0; i < segments.length; i++) {
          if (best.timePos >= cumTimeMin[i] && best.timePos <= cumTimeMin[i + 1]) {
            segIdx = i;
            break;
          }
          if (best.timePos > cumTimeMin[i + 1]) segIdx = i;
        }

        const seg = segments[segIdx];
        const segDur = Math.max(0.2, seg?.estimatedMinutes ?? 1);
        const localFrac = seg
          ? Math.min(1, Math.max(0, (best.timePos - cumTimeMin[segIdx]) / segDur))
          : 0;

        const [lat, lng] = seg
          ? interpolateAlongPolyline(seg.coordinates, localFrac)
          : [stops[0]?.lat ?? 22.308, stops[0]?.lng ?? 114.172];

        const distAtVehicle = seg
          ? cumDistM[segIdx] + seg.distanceMeters * localFrac
          : 0;
        const progressRatio = Math.min(0.995, Math.max(0.005, distAtVehicle / totalDistM));

        const nextStopIdx =
          dir === 'FORWARD'
            ? Math.min(stops.length - 1, segIdx + 1)
            : Math.max(0, segIdx);
        const nextStop = stops[nextStopIdx] ?? stops[0];

        const etaToNextStopMin =
          dir === 'FORWARD'
            ? Math.max(0, Number(((cumTimeMin[nextStopIdx] ?? best.timePos) - best.timePos).toFixed(1)))
            : Math.max(0, Number((best.timePos - (cumTimeMin[nextStopIdx] ?? 0)).toFixed(1)));

        // Smooth animation speed (progress fraction per second) based on actual segment speed
        const segFracLength = seg ? seg.distanceMeters / totalDistM : 0.05;
        const speedProgressPerSec =
          (segFracLength / (segDur * 60)) * (dir === 'FORWARD' ? 1 : -1);

        const dirLabelTc =
          dir === 'FORWARD'
            ? `往 ${best.destTc || route.destTc}`
            : `往 ${best.destTc || route.origTc}`;
        const dirLabelEn =
          dir === 'FORWARD'
            ? `To ${best.destEn || route.destEn}`
            : `To ${best.destEn || route.origEn}`;

        vehicles.push({
          id: `${route.id}:${dir}:${idx}`,
          mode: route.mode,
          route: route.route,
          direction: dir,
          directionLabelTc: dirLabelTc,
          directionLabelEn: dirLabelEn,
          progressRatio,
          speedProgressPerSec,
          lat,
          lng,
          nextStopSeq: nextStop?.seq ?? nextStopIdx + 1,
          nextStopNameTc: nextStop?.nameTc ?? '',
          nextStopNameEn: nextStop?.nameEn ?? '',
          etaToNextStopMin,
          destTc: best.destTc || (dir === 'FORWARD' ? route.destTc : route.origTc),
          destEn: best.destEn || (dir === 'FORWARD' ? route.destEn : route.origEn),
          platform: best.platform,
          trainLength: best.trainLength,
          trafficStatus: seg?.status ?? 'smooth',
          isDelayed: best.isDelayed || isDelayed,
        });
      });
    }

    // Aggregate route overall status & average speed
    const avgSpeedKmh =
      segments.length > 0
        ? Math.round(segments.reduce((s, seg) => s + seg.speedKmh, 0) / segments.length)
        : 35;

    const congestedSegs = segments.filter((s) => s.status === 'congested').length;
    const moderateSegs = segments.filter((s) => s.status === 'moderate').length;
    const overallStatus: TrafficLevel =
      isDelayed || congestedSegs >= Math.max(2, Math.ceil(segments.length * 0.2))
        ? 'congested'
        : moderateSegs >= Math.max(2, Math.ceil(segments.length * 0.35)) || congestedSegs > 0
          ? 'moderate'
          : 'smooth';

    return {
      routeId: route.id,
      mode: route.mode,
      route: route.route,
      generatedAt: new Date().toISOString(),
      overallStatus,
      avgSpeedKmh,
      headwayMinutes: medianHeadway,
      totalEstimatedMinutes: Math.round(totalEstimatedMinutes),
      totalBaseMinutes: Math.round(totalBaseMinutes),
      totalDelayMinutes,
      isDelayed,
      detectorCoverageCount,
      segments,
      vehicles: vehicles.slice(0, 18),
    };
  }
}

export const routeDynamicsService = new RouteDynamicsService();
