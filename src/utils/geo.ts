import type { Language } from '../../shared/types';

export function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

export function bearingDeg(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const toDeg = (r: number) => (r * 180) / Math.PI;
  const p1 = toRad(lat1);
  const p2 = toRad(lat2);
  const dL = toRad(lng2 - lng1);
  const y = Math.sin(dL) * Math.cos(p2);
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dL);
  return (Math.round(toDeg(Math.atan2(y, x))) + 360) % 360;
}

/** Returns signed angle (-180..+180) from userHeading toward targetBearing */
export function relativeAngleDeg(targetBearing: number, userHeading: number): number {
  return (((targetBearing - userHeading + 540) % 360) - 180);
}

/** Smooth circular angle interpolation handling 359 <-> 0 wrap-around */
export function smoothAngleDeg(prev: number | null, next: number, factor = 0.28): number {
  if (prev === null || !Number.isFinite(prev)) return ((next % 360) + 360) % 360;
  const delta = (((next - prev + 540) % 360) - 180);
  return (((prev + delta * factor) % 360) + 360) % 360;
}

const CARDINALS_TC = ['北', '東北', '東', '東南', '南', '西南', '西', '西北'];
const CARDINALS_SC = ['北', '东北', '东', '东南', '南', '西南', '西', '西北'];
const CARDINALS_EN = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];

export function cardinalLabel(deg: number, lang: Language): string {
  const idx = Math.round((((deg % 360) + 360) % 360) / 45) % 8;
  if (lang === 'en') return CARDINALS_EN[idx];
  if (lang === 'zh-CN') return CARDINALS_SC[idx];
  return CARDINALS_TC[idx];
}

export function relativeTurnLabel(relDeg: number, lang: Language): string {
  const a = Math.abs(relDeg);
  if (a <= 25) return lang === 'en' ? 'Straight ahead' : '正前方直行';
  if (a >= 155) return lang === 'en' ? 'Behind you (turn around)' : '正後方（請掉頭）';
  if (relDeg > 25 && relDeg <= 70) return lang === 'en' ? 'Front-right' : '右前方';
  if (relDeg > 70 && relDeg <= 115) return lang === 'en' ? 'To your right' : '右側方向';
  if (relDeg > 115) return lang === 'en' ? 'Back-right' : '右後方';
  if (relDeg < -25 && relDeg >= -70) return lang === 'en' ? 'Front-left' : '左前方';
  if (relDeg < -70 && relDeg >= -115) return lang === 'en' ? 'To your left' : '左側方向';
  return lang === 'en' ? 'Back-left' : '左後方';
}

export function formatDistance(meters: number, lang: Language): string {
  if (meters >= 1000) {
    return `${(meters / 1000).toFixed(2)} ${lang === 'en' ? 'km' : '公里'}`;
  }
  return `${Math.round(meters)} ${lang === 'en' ? 'm' : '米'}`;
}

export function estimateWalkMinutes(meters: number): number {
  return Math.max(1, Math.round(meters / 75));
}
