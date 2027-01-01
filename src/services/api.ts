import type {
  ArrivalAlertRule,
  DatasetHealthItem,
  HkPlaceDestination,
  MtrExitItem,
  RouteDetailResponse,
  RouteLiveDynamicsResponse,
  SearchResponse,
  SpeedCamera,
  StopEtaResponse,
  TrafficSummaryResponse,
  TransportMode,
  UnifiedStop,
  WalkRouteResponse,
} from '../../shared/types';
import { resolveApiUrl } from '../utils/platform';

async function getJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  const res = await fetch(resolveApiUrl(url), signal ? { signal } : undefined);
  if (!res.ok) {
    const text = await res.text().catch(() => res.statusText);
    throw new Error(text || `HTTP ${res.status}`);
  }
  return (await res.json()) as T;
}

interface CacheEntry<T> {
  data: T;
  expiresAt: number;
}

const routeDetailCache = new Map<string, CacheEntry<RouteDetailResponse>>();
const routeDetailInFlight = new Map<string, Promise<RouteDetailResponse>>();
const searchCache = new Map<string, CacheEntry<SearchResponse>>();
const placesCache = new Map<string, CacheEntry<{ places: HkPlaceDestination[] }>>();

const MTR_NET_STORAGE_KEY = 'hk_transit_mtr_net_v2';
const MTR_NET_TTL_MS = 24 * 60 * 60 * 1000;

function trimMap<K, V>(map: Map<K, V>, maxEntries: number) {
  while (map.size > maxEntries) {
    const oldestKey = map.keys().next().value;
    if (oldestKey === undefined) break;
    map.delete(oldestKey);
  }
}

export function getCachedMtrNetwork(): MtrNetworkOverlay | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(MTR_NET_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { savedAt?: number; data?: MtrNetworkOverlay };
    if (
      parsed?.data &&
      Array.isArray(parsed.data.lines) &&
      Array.isArray(parsed.data.exits) &&
      parsed.data.exits.length > 0 &&
      typeof parsed.savedAt === 'number' &&
      Date.now() - parsed.savedAt < MTR_NET_TTL_MS
    ) {
      return parsed.data;
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

function saveCachedMtrNetwork(data: MtrNetworkOverlay) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      MTR_NET_STORAGE_KEY,
      JSON.stringify({ savedAt: Date.now(), data }),
    );
  } catch {
    // ignore quota errors
  }
}

export interface MtrNetworkOverlay {
  lines: {
    code: string;
    nameTc: string;
    nameSc: string;
    nameEn: string;
    color: string;
    coordinates: [number, number][];
    branches: [number, number][][];
  }[];
  stations: {
    code: string;
    nameTc: string;
    nameSc: string;
    nameEn: string;
    lat: number;
    lng: number;
    lines: string[];
  }[];
  exits?: MtrExitItem[];
}

export interface HealthResponse {
  ok: boolean;
  timestamp: string;
  datasets: DatasetHealthItem[];
  notifications: {
    fcmServerConfigured: boolean;
    fcmProjectId: string | null;
    registeredTokens: number;
    activeAlerts: number;
    totalAlerts: number;
  };
}

export const api = {
  getHealth: () => getJson<HealthResponse>('/api/health'),

  search: async (
    q: string,
    mode: TransportMode | 'ALL' = 'ALL',
    limit = 30,
    signal?: AbortSignal,
  ): Promise<SearchResponse> => {
    const key = `${mode}:${limit}:${q.trim().toLowerCase()}`;
    const hit = searchCache.get(key);
    if (hit && hit.expiresAt > Date.now()) {
      return hit.data;
    }
    const data = await getJson<SearchResponse>(
      `/api/search?q=${encodeURIComponent(q)}&mode=${encodeURIComponent(mode)}&limit=${limit}`,
      signal,
    );
    searchCache.set(key, { data, expiresAt: Date.now() + 2 * 60 * 1000 });
    trimMap(searchCache, 60);
    return data;
  },

  findNearby: (lat: number, lng: number, radius = 900) =>
    getJson<{ stops: UnifiedStop[] }>(`/api/nearby?lat=${lat}&lng=${lng}&radius=${radius}`),

  getWalkRoute: (fromLat: number, fromLng: number, toLat: number, toLng: number) =>
    getJson<WalkRouteResponse>(
      `/api/walk-route?fromLat=${fromLat}&fromLng=${fromLng}&toLat=${toLat}&toLng=${toLng}`,
    ),

  getIpLocationFallback: () =>
    getJson<{ lat: number; lng: number; city: string; countryCode: string; accuracyMeters: number }>(
      '/api/geo/ip',
    ),

  getRouteDetail: async (id: string): Promise<RouteDetailResponse> => {
    const hit = routeDetailCache.get(id);
    if (hit && hit.expiresAt > Date.now()) {
      return hit.data;
    }
    const pending = routeDetailInFlight.get(id);
    if (pending) return pending;

    const req = getJson<RouteDetailResponse>(`/api/route-detail?id=${encodeURIComponent(id)}`)
      .then((data) => {
        const entry = { data, expiresAt: Date.now() + 10 * 60 * 1000 };
        routeDetailCache.set(id, entry);
        if (data.route.id !== id) {
          routeDetailCache.set(data.route.id, entry);
        }
        trimMap(routeDetailCache, 40);
        return data;
      })
      .finally(() => {
        routeDetailInFlight.delete(id);
      });

    routeDetailInFlight.set(id, req);
    return req;
  },

  prefetchRouteDetail: (id: string) => {
    const hit = routeDetailCache.get(id);
    if ((hit && hit.expiresAt > Date.now()) || routeDetailInFlight.has(id)) return;
    void api.getRouteDetail(id).catch(() => undefined);
  },

  getRouteLiveDynamics: (id: string) =>
    getJson<RouteLiveDynamicsResponse>(`/api/route-live?id=${encodeURIComponent(id)}`),

  getEta: (params: {
    mode: TransportMode;
    stopId: string;
    route?: string;
    bound?: string;
    serviceType?: string;
    routeId?: string;
    stopSeq?: number;
    lineCode?: string;
  }) => {
    const sp = new URLSearchParams({ mode: params.mode, stopId: params.stopId });
    if (params.route) sp.set('route', params.route);
    if (params.bound) sp.set('bound', params.bound);
    if (params.serviceType) sp.set('serviceType', params.serviceType);
    if (params.routeId) sp.set('routeId', params.routeId);
    if (params.stopSeq !== undefined) sp.set('stopSeq', String(params.stopSeq));
    if (params.lineCode) sp.set('lineCode', params.lineCode);
    return getJson<StopEtaResponse>(`/api/eta?${sp.toString()}`);
  },

  getMtrNetwork: async (): Promise<MtrNetworkOverlay> => {
    const data = await getJson<MtrNetworkOverlay>('/api/mtr/network?v=2');
    saveCachedMtrNetwork(data);
    return data;
  },

  getLiveTraffic: () => getJson<TrafficSummaryResponse>('/api/traffic/live'),

  getSpeedCameras: () => getJson<{ count: number; cameras: SpeedCamera[] }>('/api/traffic/cameras'),

  getAlerts: () => getJson<{ rules: ArrivalAlertRule[] }>('/api/alerts'),

  createAlert: async (payload: Omit<ArrivalAlertRule, 'id' | 'createdAt'>) => {
    const res = await fetch(resolveApiUrl('/api/alerts'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error(await res.text());
    return (await res.json()) as { rule: ArrivalAlertRule };
  },

  toggleAlert: async (id: string, enabled: boolean) => {
    const res = await fetch(resolveApiUrl(`/api/alerts/${encodeURIComponent(id)}`), {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled }),
    });
    if (!res.ok) throw new Error(await res.text());
    return (await res.json()) as { rule: ArrivalAlertRule };
  },

  deleteAlert: async (id: string) => {
    const res = await fetch(resolveApiUrl(`/api/alerts/${encodeURIComponent(id)}`), { method: 'DELETE' });
    if (!res.ok) throw new Error(await res.text());
    return (await res.json()) as { ok: boolean };
  },

  sendTestPush: async (payload: { token?: string; title?: string; body?: string }) => {
    const res = await fetch(resolveApiUrl('/api/notifications/test-push'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error(await res.text());
    return (await res.json()) as {
      ok: boolean;
      fcmResult: { sent: boolean; messageId?: string; reason?: string };
      event: { id: string; title: string; body: string; triggeredAt: string };
    };
  },

  searchPlaces: async (
    q: string,
    signal?: AbortSignal,
  ): Promise<{ places: HkPlaceDestination[] }> => {
    const key = q.trim().toLowerCase();
    const hit = placesCache.get(key);
    if (hit && hit.expiresAt > Date.now()) {
      return hit.data;
    }
    const data = await getJson<{ places: HkPlaceDestination[] }>(
      `/api/places/search?q=${encodeURIComponent(q)}`,
      signal,
    );
    placesCache.set(key, { data, expiresAt: Date.now() + 5 * 60 * 1000 });
    trimMap(placesCache, 40);
    return data;
  },
};
