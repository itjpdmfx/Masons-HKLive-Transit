// Lightweight meter-accurate GeoJSON geometry helpers for true 3D MapLibre extrusions (ribbons & stop pillars)

const METERS_PER_DEG_LAT = 111320;

function metersPerDegLng(lat: number): number {
  return 111320 * Math.cos((lat * Math.PI) / 180);
}

/**
 * Converts a [lat, lng][] polyline into a clean GeoJSON MultiPolygon of non-self-intersecting quad segments
 * of width `halfWidthMeters * 2` so MapLibre GL ALWAYS renders a solid, crisp floating 3D route ribbon
 * even on sharp Hong Kong hairpin turns and roundabouts!
 */
export function polylineToRibbonPolygon(
  coords: [number, number][],
  halfWidthMeters = 12,
): [number, number][][][] | null {
  if (coords.length < 2) return null;

  const pts: [number, number][] = [coords[0]];
  for (let i = 1; i < coords.length; i++) {
    const prev = pts[pts.length - 1];
    if (Math.abs(coords[i][0] - prev[0]) > 1e-7 || Math.abs(coords[i][1] - prev[1]) > 1e-7) {
      pts.push(coords[i]);
    }
  }
  if (pts.length < 2) return null;

  const quads: [number, number][][][] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const [lat1, lng1] = pts[i];
    const [lat2, lng2] = pts[i + 1];
    const mLng = metersPerDegLng((lat1 + lat2) / 2);

    const dx = (lng2 - lng1) * mLng;
    const dy = (lat2 - lat1) * METERS_PER_DEG_LAT;
    const len = Math.hypot(dx, dy);
    if (len < 0.5) continue;

    // Unit perpendicular normal & slight overlap cap for seamless corners
    const nx = -dy / len;
    const ny = dx / len;
    const tx = dx / len;
    const ty = dy / len;
    const cap = Math.min(halfWidthMeters * 0.45, len * 0.25);

    const dLngN = (nx * halfWidthMeters) / mLng;
    const dLatN = (ny * halfWidthMeters) / METERS_PER_DEG_LAT;
    const dLngT = (tx * cap) / mLng;
    const dLatT = (ty * cap) / METERS_PER_DEG_LAT;

    const p1L: [number, number] = [lng1 - dLngT + dLngN, lat1 - dLatT + dLatN];
    const p2L: [number, number] = [lng2 + dLngT + dLngN, lat2 + dLatT + dLatN];
    const p2R: [number, number] = [lng2 + dLngT - dLngN, lat2 + dLatT - dLatN];
    const p1R: [number, number] = [lng1 - dLngT - dLngN, lat1 - dLatT - dLatN];

    quads.push([[p1L, p2L, p2R, p1R, p1L]]);
  }

  return quads.length > 0 ? quads : null;
}

/**
 * Generates an octagon GeoJSON polygon centered at (lat, lng) with given radius in meters
 * for extruding sleek 3D vertical light beacons / pillars at Bus Stops & MTR Stations!
 */
export function createPillarPolygon(
  lat: number,
  lng: number,
  radiusMeters = 4.5,
  sides = 8,
): [number, number][][] {
  const mLng = metersPerDegLng(lat);
  const ring: [number, number][] = [];
  for (let i = 0; i < sides; i++) {
    const angle = (i / sides) * Math.PI * 2;
    const dLng = (Math.cos(angle) * radiusMeters) / mLng;
    const dLat = (Math.sin(angle) * radiusMeters) / METERS_PER_DEG_LAT;
    ring.push([lng + dLng, lat + dLat]);
  }
  ring.push(ring[0]);
  return [ring];
}

/** Computes total distance and interpolates position + forward bearing along a [lat, lng][] polyline */
export function samplePolylineAtRatio(
  coords: [number, number][],
  ratio: number,
): { lat: number; lng: number; bearing: number } {
  if (coords.length === 0) return { lat: 22.308, lng: 114.172, bearing: 0 };
  if (coords.length === 1) return { lat: coords[0][0], lng: coords[0][1], bearing: 0 };

  const segLens: number[] = [];
  let total = 0;
  for (let i = 1; i < coords.length; i++) {
    const d = Math.hypot(
      (coords[i][0] - coords[i - 1][0]) * METERS_PER_DEG_LAT,
      (coords[i][1] - coords[i - 1][1]) * metersPerDegLng(coords[i][0]),
    );
    segLens.push(d);
    total += d;
  }

  const clamped = Math.min(1, Math.max(0, ratio));
  const target = total * clamped;
  let acc = 0;

  for (let i = 0; i < segLens.length; i++) {
    const len = segLens[i];
    if (acc + len >= target || i === segLens.length - 1) {
      const t = len > 0 ? Math.min(1, Math.max(0, (target - acc) / len)) : 0;
      const p1 = coords[i];
      const p2 = coords[i + 1];
      const lat = p1[0] + (p2[0] - p1[0]) * t;
      const lng = p1[1] + (p2[1] - p1[1]) * t;

      // Look ahead ~2 points for smoother camera bearing
      const look = coords[Math.min(coords.length - 1, i + 2)];
      const dx = (look[1] - p1[1]) * metersPerDegLng(lat);
      const dy = (look[0] - p1[0]) * METERS_PER_DEG_LAT;
      const bearing = ((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 360;
      return { lat, lng, bearing };
    }
    acc += len;
  }

  const last = coords[coords.length - 1];
  return { lat: last[0], lng: last[1], bearing: 0 };
}
