// Procedural low-poly 3D vehicle models (MTR trains, double-decker buses, minibuses, light rail, ferries)
// built as layered MapLibre `fill-extrusion` GeoJSON parts that ride on top of the floating 3D route ribbon.

import type { LiveRouteVehicle, TrafficLevel, TransportMode } from '../../shared/types';

const METERS_PER_DEG_LAT = 111320;

function metersPerDegLng(lat: number): number {
  return 111320 * Math.cos((lat * Math.PI) / 180);
}

/** MapLibre (512px tiles) ground resolution in metres per CSS pixel */
export function metersPerPixel(lat: number, zoom: number): number {
  return (78271.517 * Math.cos((lat * Math.PI) / 180)) / Math.pow(2, zoom);
}

export interface PolylineSample {
  lat: number;
  lng: number;
  bearing: number;
}

export interface PolylineSampler {
  totalMeters: number;
  sampleAtDistance: (d: number) => PolylineSample;
}

/** Precomputes cumulative distances so we can place every carriage at an exact distance along curved track */
export function buildPolylineSampler(coords: [number, number][]): PolylineSampler {
  const pts = coords.filter(
    (p, i) => i === 0 || Math.abs(p[0] - coords[i - 1][0]) > 1e-8 || Math.abs(p[1] - coords[i - 1][1]) > 1e-8,
  );
  const cum: number[] = [0];
  for (let i = 1; i < pts.length; i++) {
    const midLat = (pts[i][0] + pts[i - 1][0]) / 2;
    const d = Math.hypot(
      (pts[i][0] - pts[i - 1][0]) * METERS_PER_DEG_LAT,
      (pts[i][1] - pts[i - 1][1]) * metersPerDegLng(midLat),
    );
    cum.push(cum[i - 1] + d);
  }
  const total = cum[cum.length - 1] ?? 0;

  const segBearing = (i: number): number => {
    const a = pts[i];
    const b = pts[Math.min(pts.length - 1, i + 1)];
    const dx = (b[1] - a[1]) * metersPerDegLng(a[0]);
    const dy = (b[0] - a[0]) * METERS_PER_DEG_LAT;
    return ((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 360;
  };

  const sampleAtDistance = (dRaw: number): PolylineSample => {
    if (pts.length === 0) return { lat: 22.308, lng: 114.172, bearing: 0 };
    if (pts.length === 1 || total <= 0) return { lat: pts[0][0], lng: pts[0][1], bearing: 0 };
    const d = Math.min(total, Math.max(0, dRaw));

    // Binary search for segment
    let lo = 0;
    let hi = cum.length - 1;
    while (lo < hi - 1) {
      const mid = (lo + hi) >> 1;
      if (cum[mid] <= d) lo = mid;
      else hi = mid;
    }
    const segLen = cum[hi] - cum[lo];
    const t = segLen > 0 ? (d - cum[lo]) / segLen : 0;
    const a = pts[lo];
    const b = pts[hi];

    // Blend bearing smoothly near vertices so carriages bend naturally through curves
    const bCur = segBearing(lo);
    let bearing = bCur;
    if (t > 0.75 && hi < pts.length - 1) {
      const bNext = segBearing(hi);
      const diff = ((bNext - bCur + 540) % 360) - 180;
      bearing = (bCur + diff * ((t - 0.75) / 0.25) * 0.5 + 360) % 360;
    } else if (t < 0.25 && lo > 0) {
      const bPrev = segBearing(lo - 1);
      const diff = ((bCur - bPrev + 540) % 360) - 180;
      bearing = (bPrev + diff * (0.5 + (t / 0.25) * 0.5) + 360) % 360;
    }

    return { lat: a[0] + (b[0] - a[0]) * t, lng: a[1] + (b[1] - a[1]) * t, bearing };
  };

  return { totalMeters: total, sampleAtDistance };
}

interface FootprintOpts {
  frontTaper?: number; // 0 = flat front, >0 = streamlined nose length as fraction of length
  rearTaper?: number;
  chamfer?: number; // corner chamfer in metres
}

/** Oriented, chamfered (optionally nose-tapered) vehicle footprint polygon ring in [lng, lat] */
function orientedFootprint(
  lat: number,
  lng: number,
  bearingDeg: number,
  length: number,
  width: number,
  opts: FootprintOpts = {},
  forwardShift = 0,
): [number, number][] {
  const b = (bearingDeg * Math.PI) / 180;
  const fx = Math.sin(b);
  const fy = Math.cos(b);
  const rx = Math.cos(b);
  const ry = -Math.sin(b);
  const mLng = metersPerDegLng(lat);

  const hl = length / 2;
  const hw = width / 2;
  const c = Math.min(opts.chamfer ?? width * 0.16, hw * 0.6, hl * 0.4);
  const noseLen = opts.frontTaper ? Math.min(length * opts.frontTaper, hl * 0.8) : c;
  const noseHalf = opts.frontTaper ? hw * 0.42 : hw - c;
  const tailLen = opts.rearTaper ? Math.min(length * opts.rearTaper, hl * 0.8) : c;
  const tailHalf = opts.rearTaper ? hw * 0.42 : hw - c;

  const local: [number, number][] = [
    [-hl + tailLen, -hw],
    [hl - noseLen, -hw],
    [hl, -noseHalf],
    [hl, noseHalf],
    [hl - noseLen, hw],
    [-hl + tailLen, hw],
    [-hl, tailHalf],
    [-hl, -tailHalf],
  ];

  const ring = local.map(([u0, v]) => {
    const u = u0 + forwardShift;
    return [lng + (u * fx + v * rx) / mLng, lat + (u * fy + v * ry) / METERS_PER_DEG_LAT] as [number, number];
  });
  ring.push(ring[0]);
  return ring;
}

interface Band {
  from: number; // fraction of H
  to: number;
  color: string;
  widthScale?: number;
  lengthScale?: number;
}

interface VehicleSpec {
  realLength: number;
  realWidth: number;
  realHeight: number;
  targetPx: number; // screen-length target per car/vehicle
  defaultCars: number;
  carGapFrac: number;
  nose: number; // nose taper fraction for lead/tail
  bands: (routeColor: string) => Band[];
}

const GLASS = '#0e2a47';
const SKIRT = '#0b1220';

const SPECS: Record<TransportMode, VehicleSpec> = {
  // MTR EMU: pearl-silver metro cars with bold line-colour livery belt, roof trim & streamlined bullet nose
  MTR: {
    realLength: 22,
    realWidth: 3.1,
    realHeight: 3.9,
    targetPx: 19,
    defaultCars: 8,
    carGapFrac: 0.08,
    nose: 0.25,
    bands: (c) => [
      { from: 0, to: 0.14, color: SKIRT, widthScale: 0.86, lengthScale: 0.94 },
      { from: 0.14, to: 0.4, color: c },
      { from: 0.4, to: 0.52, color: '#f1f5f9' },
      { from: 0.52, to: 0.82, color: GLASS, widthScale: 0.93, lengthScale: 0.97 },
      { from: 0.82, to: 0.9, color: c },
      { from: 0.9, to: 1, color: '#f8fafc' },
    ],
  },
  // Light Rail: shorter articulated cars, yellow/route livery
  LRT: {
    realLength: 20,
    realWidth: 2.65,
    realHeight: 3.7,
    targetPx: 14,
    defaultCars: 2,
    carGapFrac: 0.06,
    nose: 0.14,
    bands: (c) => [
      { from: 0, to: 0.14, color: SKIRT, widthScale: 0.86, lengthScale: 0.94 },
      { from: 0.14, to: 0.48, color: c },
      { from: 0.48, to: 0.8, color: GLASS, widthScale: 0.93, lengthScale: 0.97 },
      { from: 0.8, to: 1, color: '#f1f5f9' },
    ],
  },
  // KMB / LWB: iconic Hong Kong double-decker with two window decks
  KMB: {
    realLength: 12,
    realWidth: 2.55,
    realHeight: 4.4,
    targetPx: 26,
    defaultCars: 1,
    carGapFrac: 0,
    nose: 0,
    bands: (c) => [
      { from: 0, to: 0.1, color: SKIRT, widthScale: 0.9, lengthScale: 0.92 },
      { from: 0.1, to: 0.3, color: c },
      { from: 0.3, to: 0.47, color: GLASS, widthScale: 0.93, lengthScale: 0.96 },
      { from: 0.47, to: 0.56, color: c },
      { from: 0.56, to: 0.86, color: GLASS, widthScale: 0.93, lengthScale: 0.96 },
      { from: 0.86, to: 1, color: '#f8fafc' },
    ],
  },
  // Citybus: double-decker, yellow livery
  CTB: {
    realLength: 12,
    realWidth: 2.55,
    realHeight: 4.4,
    targetPx: 26,
    defaultCars: 1,
    carGapFrac: 0,
    nose: 0,
    bands: (c) => [
      { from: 0, to: 0.1, color: SKIRT, widthScale: 0.9, lengthScale: 0.92 },
      { from: 0.1, to: 0.3, color: c },
      { from: 0.3, to: 0.47, color: GLASS, widthScale: 0.93, lengthScale: 0.96 },
      { from: 0.47, to: 0.56, color: c },
      { from: 0.56, to: 0.86, color: GLASS, widthScale: 0.93, lengthScale: 0.96 },
      { from: 0.86, to: 1, color: '#f8fafc' },
    ],
  },
  // Green minibus: green skirt + cream upper body
  GMB: {
    realLength: 7.2,
    realWidth: 2.3,
    realHeight: 2.8,
    targetPx: 20,
    defaultCars: 1,
    carGapFrac: 0,
    nose: 0.1,
    bands: (c) => [
      { from: 0, to: 0.14, color: SKIRT, widthScale: 0.9, lengthScale: 0.9 },
      { from: 0.14, to: 0.46, color: c },
      { from: 0.46, to: 0.8, color: GLASS, widthScale: 0.93, lengthScale: 0.95 },
      { from: 0.8, to: 1, color: '#f5f0dc' },
    ],
  },
  // Ferry: dark hull + white superstructure
  FERRY: {
    realLength: 34,
    realWidth: 9,
    realHeight: 6,
    targetPx: 32,
    defaultCars: 1,
    carGapFrac: 0,
    nose: 0.28,
    bands: (c) => [
      { from: 0, to: 0.34, color: '#1e293b' },
      { from: 0.34, to: 0.42, color: c },
      { from: 0.42, to: 0.72, color: '#f8fafc', widthScale: 0.82, lengthScale: 0.74 },
      { from: 0.72, to: 0.86, color: GLASS, widthScale: 0.76, lengthScale: 0.6 },
      { from: 0.86, to: 1, color: '#f1f5f9', widthScale: 0.7, lengthScale: 0.5 },
    ],
  },
};

export const VEHICLE_TRAFFIC_HEX: Record<TrafficLevel, string> = {
  smooth: '#22c55e',
  moderate: '#f59e0b',
  congested: '#ef4444',
};

export interface VehicleModelBuild {
  parts: GeoJSON.Feature[];
  shadows: GeoJSON.Feature[];
  topAltitude: number; // metres above ground of roof (for floating label offset)
  anchor: { lat: number; lng: number };
}

/**
 * Builds a complete layered 3D vehicle (all carriages + livery bands + roof traffic light-bar + headlights)
 * at `headDistance` metres along the track, scaled for constant on-screen legibility at the current zoom.
 */
export function buildVehicleModel(
  vehicle: LiveRouteVehicle,
  sampler: PolylineSampler,
  headDistance: number,
  travelSign: 1 | -1,
  routeColor: string,
  deckAltitude: number,
  zoom: number,
): VehicleModelBuild {
  const spec = SPECS[vehicle.mode] ?? SPECS.KMB;
  const head = sampler.sampleAtDistance(headDistance);
  const mpp = metersPerPixel(head.lat, zoom);

  // Screen-consistent scale (never smaller than real life, capped when zoomed far out)
  const s = Math.min(10, Math.max(1, (spec.targetPx * mpp) / spec.realLength));
  const L = spec.realLength * s;
  const W = spec.realWidth * s * 1.35;
  const H = spec.realHeight * s;
  const gap = L * spec.carGapFrac;

  const requestedCars =
    vehicle.mode === 'MTR' || vehicle.mode === 'LRT'
      ? Math.min(Math.max(vehicle.trainLength ?? spec.defaultCars, 1), spec.defaultCars)
      : 1;
  const cars = vehicle.mode === 'MTR' ? (zoom < 13.5 ? Math.min(requestedCars, 3) : zoom < 15 ? Math.min(requestedCars, 5) : requestedCars) : requestedCars;

  const statusColor = VEHICLE_TRAFFIC_HEX[vehicle.trafficStatus] ?? VEHICLE_TRAFFIC_HEX.smooth;
  const bands = spec.bands(routeColor);
  const parts: GeoJSON.Feature[] = [];
  const shadows: GeoJSON.Feature[] = [];

  for (let i = 0; i < cars; i++) {
    const centerDist = headDistance - travelSign * (L / 2 + i * (L + gap));
    if (centerDist < 0 || centerDist > sampler.totalMeters) continue;
    const smp = sampler.sampleAtDistance(centerDist);
    const bearing = travelSign === 1 ? smp.bearing : (smp.bearing + 180) % 360;
    const isLead = i === 0;
    const isTail = i === cars - 1;
    const fp: FootprintOpts = {
      frontTaper: isLead && spec.nose ? spec.nose : 0,
      rearTaper: isTail && spec.nose && cars > 1 ? spec.nose : 0,
      chamfer: W * 0.14,
    };

    for (const band of bands) {
      parts.push({
        type: 'Feature',
        properties: {
          color: band.color,
          base: deckAltitude + band.from * H,
          height: deckAltitude + band.to * H,
        },
        geometry: {
          type: 'Polygon',
          coordinates: [
            orientedFootprint(
              smp.lat,
              smp.lng,
              bearing,
              L * (band.lengthScale ?? 1),
              W * (band.widthScale ?? 1),
              fp,
            ),
          ],
        },
      });
    }

    // Roof light-bar coloured by live corridor traffic status (green / amber / red)
    parts.push({
      type: 'Feature',
      properties: { color: statusColor, base: deckAltitude + H, height: deckAltitude + H * 1.08 },
      geometry: {
        type: 'Polygon',
        coordinates: [orientedFootprint(smp.lat, smp.lng, bearing, L * 0.62, W * 0.4, { chamfer: W * 0.08 })],
      },
    });

    // Glowing headlights on the leading car / bus front
    if (isLead) {
      parts.push({
        type: 'Feature',
        properties: {
          color: vehicle.isDelayed ? '#fb7185' : '#fef08a',
          base: deckAltitude + H * 0.2,
          height: deckAltitude + H * 0.36,
        },
        geometry: {
          type: 'Polygon',
          coordinates: [
            orientedFootprint(
              smp.lat,
              smp.lng,
              bearing,
              Math.max(L * 0.05, 0.6),
              W * (fp.frontTaper ? 0.36 : 0.78),
              { chamfer: 0.1 },
              L / 2 - Math.max(L * 0.05, 0.6) / 2 + L * 0.012,
            ),
          ],
        },
      });
    }

    // Soft ground shadow (gives a strong sense of altitude when the vehicle floats on the elevated ribbon)
    shadows.push({
      type: 'Feature',
      properties: {},
      geometry: {
        type: 'Polygon',
        coordinates: [orientedFootprint(smp.lat, smp.lng, bearing, L * 1.04, W * 1.12, fp)],
      },
    });
  }

  return {
    parts,
    shadows,
    topAltitude: deckAltitude + H * 1.08,
    anchor: { lat: head.lat, lng: head.lng },
  };
}
