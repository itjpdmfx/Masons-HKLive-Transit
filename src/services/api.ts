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

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) {
    const text = await res.text().catch(() => res.statusText);
    throw new Error(text || `HTTP ${res.status}`);
  }
  return (await res.json()) as T;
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

  search: (q: string, mode: TransportMode | 'ALL' = 'ALL', limit = 30) =>
    getJson<SearchResponse>(
      `/api/search?q=${encodeURIComponent(q)}&mode=${encodeURIComponent(mode)}&limit=${limit}`,
    ),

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

  getRouteDetail: (id: string) =>
    getJson<RouteDetailResponse>(`/api/route-detail?id=${encodeURIComponent(id)}`),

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

  getMtrNetwork: () => getJson<MtrNetworkOverlay>('/api/mtr/network?v=2'),

  getLiveTraffic: () => getJson<TrafficSummaryResponse>('/api/traffic/live'),

  getSpeedCameras: () => getJson<{ count: number; cameras: SpeedCamera[] }>('/api/traffic/cameras'),

  getAlerts: () => getJson<{ rules: ArrivalAlertRule[] }>('/api/alerts'),

  createAlert: async (payload: Omit<ArrivalAlertRule, 'id' | 'createdAt'>) => {
    const res = await fetch('/api/alerts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error(await res.text());
    return (await res.json()) as { rule: ArrivalAlertRule };
  },

  toggleAlert: async (id: string, enabled: boolean) => {
    const res = await fetch(`/api/alerts/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled }),
    });
    if (!res.ok) throw new Error(await res.text());
    return (await res.json()) as { rule: ArrivalAlertRule };
  },

  deleteAlert: async (id: string) => {
    const res = await fetch(`/api/alerts/${encodeURIComponent(id)}`, { method: 'DELETE' });
    if (!res.ok) throw new Error(await res.text());
    return (await res.json()) as { ok: boolean };
  },

  sendTestPush: async (payload: { token?: string; title?: string; body?: string }) => {
    const res = await fetch('/api/notifications/test-push', {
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

  searchPlaces: (q: string) =>
    getJson<{ places: HkPlaceDestination[] }>(`/api/places/search?q=${encodeURIComponent(q)}`),
};
