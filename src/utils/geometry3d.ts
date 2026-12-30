// Lightweight meter-accurate GeoJSON geometry helpers for true 3D MapLibre extrusions (ribbons & stop pillars)

const METERS_PER_DEG_LAT = 111320;

function metersPerDegLng(lat: number): number {
  return 111320 * Math.cos((lat * Math.PI) / 180);
}

/**
 * Converts a [lat, lng][] polyline into a clean GeoJSON Polygon ribbon of width `halfWidthMeters * 2`
 * so MapLibre GL can extrude it into a genuine floating 3D route tube/ribbon above the streets!
 */
export function polylineToRibbonPolygon(
  coords: [number, number][],
  halfWidthMeters = 4.2,
): [number, number][][] | null {
  if (coords.length < 2) return null;

  // Deduplicate identical consecutive vertices
  const pts: [number, number][] = [coords[0]];
  for (let i = 1; i < coords.length; i++) {
    const prev = pts[pts.length - 1];
    if (Math.abs(coords[i][0] - prev[0]) > 1e-7 || Math.abs(coords[i][1] - prev[1]) > 1e-7) {
      pts.push(coords[i]);
    }
  }
  if (pts.length < 2) return null;

  const leftSide: [number, number][] = [];
  const rightSide: [number, number][] = [];

  for (let i = 0; i < pts.length; i++) {
    const [lat, lng] = pts[i];
    const mLng = metersPerDegLng(lat);

    const prev = pts[Math.max(0, i - 1)];
    const next = pts[Math.min(pts.length - 1, i + 1)];

    const dx = (next[1] - prev[1]) * mLng;
    const dy = (next[0] - prev[0]) * METERS_PER_DEG_LAT;
    const len = Math.hypot(dx, dy) || 1;

    // Unit perpendicular normal
    const nx = -dy / len;
    const ny = dx / len;

    const dLng = (nx * halfWidthMeters) / mLng;
    const dLat = (ny * halfWidthMeters) / METERS_PER_DEG_LAT;

    leftSide.push([lng + dLng, lat + dLat]);
    rightSide.push([lng - dLng, lat - dLat]);
  }

  const ring: [number, number][] = [...leftSide, ...rightSide.reverse(), leftSide[0]];
  return [ring];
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
