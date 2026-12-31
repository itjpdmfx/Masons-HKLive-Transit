import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import cors from 'cors';
import compression from 'compression';
import type { HkPlaceDestination, TransportMode } from '../shared/types.js';
import { MTR_LINES, MTR_STATIONS, getMtrLineGeometry } from './data/mtrData.js';
import { transitDataService } from './services/transitDataService.js';
import { roadTrafficService } from './services/roadTrafficService.js';
import { routeDynamicsService } from './services/routeDynamicsService.js';
import { fcmAlertService } from './services/fcmAlertService.js';
import { haversineMeters } from './utils/textNormalize.js';

const app = express();
const PORT = Number(process.env.PORT || 3001);

app.use(cors());
app.use(compression());
app.use(express.json({ limit: '1mb' }));

// Warm up transit & road catalogs immediately when running as persistent local server
if (!process.env.VERCEL) {
  void transitDataService.ensureInitialized();
  void roadTrafficService.getTrafficSummary();
  void roadTrafficService.getSpeedCameras();
}

app.get('/api/health', async (_req, res) => {
  await transitDataService.ensureInitialized();
  res.json({
    ok: true,
    timestamp: new Date().toISOString(),
    datasets: [...transitDataService.getDatasetHealth(), ...roadTrafficService.getHealth()],
    notifications: fcmAlertService.getStatus(),
  });
});

app.get('/api/search', async (req, res) => {
  try {
    const q = String(req.query.q ?? '');
    const mode = (String(req.query.mode ?? 'ALL').toUpperCase() || 'ALL') as TransportMode | 'ALL';
    const limit = Math.min(Math.max(Number(req.query.limit) || 30, 5), 60);
    const result = await transitDataService.search(q, mode, limit);
    res.setHeader('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=600');
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

app.get('/api/nearby', async (req, res) => {
  try {
    const lat = Number(req.query.lat);
    const lng = Number(req.query.lng);
    const radius = Math.min(Number(req.query.radius) || 900, 3000);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      res.status(400).json({ error: 'Valid lat and lng query parameters are required' });
      return;
    }
    const stops = await transitDataService.findNearbyStops(lat, lng, radius, 25);
    res.json({ lat, lng, radius, stops });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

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

function formatOsrmStep(type?: string, modifier?: string, name?: string): string {
  const road = name ? `沿 ${name} ` : '';
  if (type === 'arrive') return '抵達目標車站 / 上車位置';
  if (type === 'depart') return `${road}開始步行前往`;
  const modMap: Record<string, string> = {
    left: '左轉',
    'slight left': '靠左前方',
    'sharp left': '向左急轉',
    right: '右轉',
    'slight right': '靠右前方',
    'sharp right': '向右急轉',
    straight: '直行',
    uturn: '掉頭',
  };
  const turn = (modifier && modMap[modifier]) || '繼續前行';
  return `${turn}${name ? `進入 ${name}` : ''}`;
}

app.get('/api/walk-route', async (req, res) => {
  const fromLat = Number(req.query.fromLat);
  const fromLng = Number(req.query.fromLng);
  const toLat = Number(req.query.toLat);
  const toLng = Number(req.query.toLng);
  if (
    !Number.isFinite(fromLat) ||
    !Number.isFinite(fromLng) ||
    !Number.isFinite(toLat) ||
    !Number.isFinite(toLng)
  ) {
    res.status(400).json({ error: 'Valid fromLat, fromLng, toLat, toLng are required' });
    return;
  }

  const directDist = haversineMeters(fromLat, fromLng, toLat, toLng);
  const bearingDeg = calcBearingDeg(fromLat, fromLng, toLat, toLng);

  // Real Hong Kong pedestrian footpath routing via FOSSGIS OSM routed-foot server
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4500);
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
          legs?: {
            steps?: {
              distance: number;
              name?: string;
              maneuver?: { type?: string; modifier?: string };
            }[];
          }[];
        }[];
      };
      const best = json.routes?.[0];
      if (
        best?.geometry?.coordinates?.length &&
        best.distance <= Math.max(directDist * 2.5, directDist + 280)
      ) {
        const coords: [number, number][] = best.geometry.coordinates.map(([lng, lat]) => [lat, lng]);
        // Human comfortable HK walking speed ~75m/min (4.5 km/h including crosswalks)
        const walkMins = Math.max(1, Math.round(best.distance / 75));
        const steps = (best.legs?.[0]?.steps ?? [])
          .filter((s) => s.distance >= 5 || s.maneuver?.type === 'arrive')
          .slice(0, 8)
          .map((s) => ({
            instruction: formatOsrmStep(s.maneuver?.type, s.maneuver?.modifier, s.name),
            distanceMeters: Math.round(s.distance),
            name: s.name || '',
          }));
        res.json({
          from: { lat: fromLat, lng: fromLng },
          to: { lat: toLat, lng: toLng },
          distanceMeters: Math.round(best.distance),
          durationMinutes: walkMins,
          bearingDeg,
          coordinates: coords,
          source: 'osrm-foot',
          steps,
        });
        return;
      }
    }
  } catch {
    // Graceful direct-line fallback
  }

  const walkMins = Math.max(1, Math.round((directDist * 1.2) / 75));
  res.json({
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
        instruction: `沿直線方向步行約 ${Math.round(directDist)} 米前往車站`,
        distanceMeters: Math.round(directDist),
        name: '',
      },
    ],
  });
});

// Network/IP approximate fallback for desktop browsers without GPS/OS location permissions
app.get('/api/geo/ip', async (_req, res) => {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4500);
    const r = await fetch('https://ipwho.is/', { signal: controller.signal });
    clearTimeout(timer);
    if (r.ok) {
      const d = (await r.json()) as {
        success?: boolean;
        latitude?: number;
        longitude?: number;
        city?: string;
        country_code?: string;
      };
      if (d.success && Number.isFinite(d.latitude) && Number.isFinite(d.longitude)) {
        res.json({
          lat: d.latitude,
          lng: d.longitude,
          city: d.city || 'Unknown',
          countryCode: d.country_code || '',
          accuracyMeters: 1500,
        });
        return;
      }
    }
  } catch {
    // fallback to Hong Kong Central
  }
  res.json({
    lat: 22.2819,
    lng: 114.1581,
    city: 'Hong Kong (Central)',
    countryCode: 'HK',
    accuracyMeters: 2000,
  });
});

// Official HKSAR Government Address Lookup Service (ALS) landmark/building search for Pokeguide-style AR walking destinations
app.get('/api/places/search', async (req, res) => {
  const q = String(req.query.q ?? '').trim();
  if (q.length < 2) {
    res.json({ places: [] as HkPlaceDestination[] });
    return;
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4200);
    const alsRes = await fetch(
      `https://www.als.gov.hk/lookup?q=${encodeURIComponent(q)}&n=6`,
      {
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      },
    );
    clearTimeout(timer);

    if (!alsRes.ok) {
      res.json({ places: [] as HkPlaceDestination[] });
      return;
    }

    const raw = (await alsRes.json()) as {
      SuggestedAddress?: Array<{
        Address?: {
          PremisesAddress?: {
            ChiPremisesAddress?: {
              BuildingName?: string;
              Region?: string;
              ChiDistrict?: { DcDistrict?: string };
              ChiEstate?: { EstateName?: string };
              ChiStreet?: { StreetName?: string; BuildingNoFrom?: string };
            };
            EngPremisesAddress?: {
              BuildingName?: string;
              Region?: string;
              EngDistrict?: { DcDistrict?: string };
              EngEstate?: { EstateName?: string };
              EngStreet?: { StreetName?: string; BuildingNoFrom?: string };
            };
            GeospatialInformation?: {
              Latitude?: string;
              Longitude?: string;
            };
          };
        };
      }>;
    };

    const mtrList = Object.values(MTR_STATIONS);
    const seen = new Set<string>();
    const places: HkPlaceDestination[] = [];

    for (const item of raw.SuggestedAddress ?? []) {
      const prem = item.Address?.PremisesAddress;
      const lat = Number(prem?.GeospatialInformation?.Latitude);
      const lng = Number(prem?.GeospatialInformation?.Longitude);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;

      const dedupKey = `${lat.toFixed(4)}:${lng.toFixed(4)}`;
      if (seen.has(dedupKey)) continue;
      seen.add(dedupKey);

      const chi = prem?.ChiPremisesAddress;
      const eng = prem?.EngPremisesAddress;

      const chiStreetFull = chi?.ChiStreet?.StreetName
        ? `${chi.ChiStreet.StreetName}${chi.ChiStreet.BuildingNoFrom ? `${chi.ChiStreet.BuildingNoFrom}號` : ''}`
        : '';
      const engStreetFull = eng?.EngStreet?.StreetName
        ? `${eng.EngStreet.BuildingNoFrom ? `${eng.EngStreet.BuildingNoFrom} ` : ''}${eng.EngStreet.StreetName}`
        : '';

      const nameTc =
        chi?.BuildingName || chi?.ChiEstate?.EstateName || chiStreetFull || q;
      const nameEn =
        eng?.BuildingName || eng?.EngEstate?.EstateName || engStreetFull || nameTc;

      const addressTc = [chi?.ChiDistrict?.DcDistrict, chi?.ChiEstate?.EstateName, chiStreetFull]
        .filter((part, idx, arr) => Boolean(part) && part !== nameTc && arr.indexOf(part) === idx)
        .join(' · ');
      const addressEn = [engStreetFull, eng?.EngEstate?.EstateName, eng?.EngDistrict?.DcDistrict]
        .filter((part, idx, arr) => Boolean(part) && part !== nameEn && arr.indexOf(part) === idx)
        .join(', ');

      // Find nearest MTR station for Pokeguide-style transit + AR last-mile guidance
      let bestMtr = mtrList[0];
      let bestDist = Infinity;
      for (const st of mtrList) {
        const d = haversineMeters(lat, lng, st.lat, st.lng);
        if (d < bestDist) {
          bestDist = d;
          bestMtr = st;
        }
      }

      places.push({
        id: `PLACE:${lat.toFixed(5)},${lng.toFixed(5)}`,
        nameTc,
        nameEn,
        addressTc: addressTc || chi?.Region || '香港',
        addressEn: addressEn || eng?.Region || 'Hong Kong',
        lat,
        lng,
        nearestMtrCode: bestMtr?.code,
        nearestMtrNameTc: bestMtr?.nameTc,
        nearestMtrNameEn: bestMtr?.nameEn,
        nearestMtrDistMeters: Number.isFinite(bestDist) ? Math.round(bestDist) : undefined,
        nearestMtrPrimaryLine: bestMtr?.lines[0],
      });
    }

    res.setHeader('Cache-Control', 'public, s-maxage=3600, stale-while-revalidate=86400');
    res.json({ places });
  } catch {
    res.json({ places: [] as HkPlaceDestination[] });
  }
});

app.get('/api/route-detail', async (req, res) => {
  try {
    const id = String(req.query.id ?? '').trim();
    if (!id) {
      res.status(400).json({ error: 'Missing route id' });
      return;
    }
    const detail = await transitDataService.getRouteDetail(id);
    res.setHeader('Cache-Control', 'public, s-maxage=1800, stale-while-revalidate=86400');
    res.json(detail);
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

app.get('/api/route-live', async (req, res) => {
  try {
    const id = String(req.query.id ?? '').trim();
    if (!id) {
      res.status(400).json({ error: 'Missing route id' });
      return;
    }
    const dynamics = await routeDynamicsService.getRouteDynamics(id);
    res.setHeader('Cache-Control', 'public, s-maxage=15, stale-while-revalidate=30');
    res.json(dynamics);
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

app.get('/api/eta', async (req, res) => {
  try {
    const mode = String(req.query.mode ?? '').toUpperCase() as TransportMode;
    const stopId = String(req.query.stopId ?? '').trim();
    if (!mode || !stopId) {
      res.status(400).json({ error: 'Missing mode or stopId' });
      return;
    }
    const result = await transitDataService.getEta({
      mode,
      stopId,
      route: req.query.route ? String(req.query.route) : undefined,
      bound: req.query.bound ? String(req.query.bound) : undefined,
      serviceType: req.query.serviceType ? String(req.query.serviceType) : undefined,
      routeId: req.query.routeId ? String(req.query.routeId) : undefined,
      stopSeq: req.query.stopSeq ? String(req.query.stopSeq) : undefined,
      lineCode: req.query.lineCode ? String(req.query.lineCode) : undefined,
    });
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

// Return full MTR network overlay for rendering all 10 MTR lines on the map (including harbour & Tsing Ma Bridge waypoints!)
app.get('/api/mtr/network', (_req, res) => {
  const lines = MTR_LINES.map((line) => {
    const mainCoords = getMtrLineGeometry(line.code);
    const branchCoords = (line.branches ?? []).map((b) =>
      b
        .map((c) => MTR_STATIONS[c])
        .filter(Boolean)
        .map((s) => [s.lat, s.lng] as [number, number]),
    );
    return {
      code: line.code,
      nameTc: line.nameTc,
      nameSc: line.nameSc,
      nameEn: line.nameEn,
      color: line.color,
      coordinates: mainCoords,
      branches: branchCoords,
    };
  });
  res.setHeader('Cache-Control', 'public, s-maxage=86400, stale-while-revalidate=86400');
  res.json({ lines, stations: Object.values(MTR_STATIONS) });
});

app.get('/api/traffic/live', async (_req, res) => {
  try {
    const summary = await roadTrafficService.getTrafficSummary();
    res.setHeader('Cache-Control', 'public, s-maxage=30, stale-while-revalidate=60');
    res.json(summary);
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

app.get('/api/traffic/cameras', async (_req, res) => {
  try {
    const cameras = await roadTrafficService.getSpeedCameras();
    res.setHeader('Cache-Control', 'public, s-maxage=86400, stale-while-revalidate=86400');
    res.json({ count: cameras.length, cameras });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

// FCM & PWA Arrival Notification endpoints
app.get('/api/notifications/status', (_req, res) => {
  res.json(fcmAlertService.getStatus());
});

app.post('/api/notifications/register', (req, res) => {
  try {
    const token = String(req.body?.token ?? '').trim();
    const result = fcmAlertService.registerToken(token);
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

app.post('/api/notifications/test-push', async (req, res) => {
  try {
    const result = await fcmAlertService.sendTestPush({
      token: req.body?.token ? String(req.body.token) : undefined,
      title: req.body?.title ? String(req.body.title) : undefined,
      body: req.body?.body ? String(req.body.body) : undefined,
    });
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

app.get('/api/alerts', (_req, res) => {
  res.json({ rules: fcmAlertService.listRules() });
});

app.post('/api/alerts', (req, res) => {
  try {
    const b = req.body;
    if (!b?.mode || !b?.route || !b?.stopId) {
      res.status(400).json({ error: 'Missing required fields: mode, route, stopId' });
      return;
    }
    const rule = fcmAlertService.addRule({
      mode: b.mode,
      route: String(b.route),
      routeId: b.routeId ? String(b.routeId) : undefined,
      bound: b.bound ? String(b.bound) : undefined,
      serviceType: b.serviceType ? String(b.serviceType) : undefined,
      region: b.region ? String(b.region) : undefined,
      lineCode: b.lineCode ? String(b.lineCode) : undefined,
      stopId: String(b.stopId),
      stopNameTc: String(b.stopNameTc || b.stopId),
      stopNameEn: String(b.stopNameEn || b.stopNameTc || b.stopId),
      destTc: String(b.destTc || ''),
      destEn: String(b.destEn || b.destTc || ''),
      thresholdMinutes: Math.max(1, Math.min(30, Number(b.thresholdMinutes) || 5)),
      enabled: b.enabled !== false,
      fcmToken: b.fcmToken ? String(b.fcmToken) : undefined,
    });
    res.status(201).json({ rule });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

app.patch('/api/alerts/:id', (req, res) => {
  const updated = fcmAlertService.updateRule(req.params.id, req.body ?? {});
  if (!updated) {
    res.status(404).json({ error: 'Alert rule not found' });
    return;
  }
  res.json({ rule: updated });
});

app.delete('/api/alerts/:id', (req, res) => {
  const deleted = fcmAlertService.deleteRule(req.params.id);
  if (!deleted) {
    res.status(404).json({ error: 'Alert rule not found' });
    return;
  }
  res.json({ ok: true });
});

app.get('/api/alerts/stream', (_req, res) => {
  fcmAlertService.attachSseClient(res);
});

// Serve built frontend in local production mode (on Vercel, dist/ is served by the Edge CDN)
if (!process.env.VERCEL) {
  const distDir = path.resolve(process.cwd(), 'dist');
  if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[HK Live Transit API] Running on http://127.0.0.1:${PORT}`);
  });
}

export default app;
