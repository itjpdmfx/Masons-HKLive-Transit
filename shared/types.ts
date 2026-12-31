export type TransportMode = 'KMB' | 'CTB' | 'MTR' | 'LRT' | 'GMB' | 'FERRY';

export type Language = 'zh-HK' | 'zh-CN' | 'en';

export interface UnifiedRoute {
  id: string;
  mode: TransportMode;
  operator: string;
  route: string;
  bound: string;
  serviceType?: string;
  routeId?: string;
  region?: 'HKI' | 'KLN' | 'NT';
  origEn: string;
  origTc: string;
  origSc: string;
  destEn: string;
  destTc: string;
  destSc: string;
  color: string;
  fare?: string;
  description?: string;
}

export interface UnifiedStop {
  id: string;
  stopId: string;
  mode: TransportMode;
  nameEn: string;
  nameTc: string;
  nameSc: string;
  lat: number;
  lng: number;
  seq?: number;
  lines?: string[];
  lineCode?: string;
  distanceMeters?: number;
}

export interface EtaItem {
  etaSeq: number;
  eta: string | null;
  minutes: number | null;
  timeTextTc: string;
  timeTextEn: string;
  destEn: string;
  destTc: string;
  destSc: string;
  platform?: string;
  trainLength?: number;
  direction?: string;
  route?: string;
  operator?: string;
  remarkEn?: string;
  remarkTc?: string;
  remarkSc?: string;
  isDelayed?: boolean;
  dataTimestamp?: string;
}

export interface StopEtaResponse {
  stop: UnifiedStop | null;
  route?: string;
  mode: TransportMode;
  generatedAt: string;
  isDelayed?: boolean;
  etas: EtaItem[];
  byDirection?: Record<string, EtaItem[]>;
}

export interface RouteDetailResponse {
  route: UnifiedRoute;
  stops: UnifiedStop[];
  geometry: [number, number][];
  geometrySource: 'hktd-geojson' | 'mtr-track' | 'stop-sequence';
  fare?: string;
  oppositeRoute?: UnifiedRoute | null;
  variants?: UnifiedRoute[];
}

export interface SearchResponse {
  query: string;
  routes: UnifiedRoute[];
  stops: UnifiedStop[];
  totalRoutes: number;
  totalStops: number;
}

export interface TrafficDetectorPoint {
  id: string;
  roadNameEn: string;
  roadNameTc: string;
  direction: string;
  district: string;
  lat: number;
  lng: number;
  speedKmh: number | null;
  volume: number | null;
  occupancy: number | null;
  status: 'smooth' | 'moderate' | 'congested' | 'unknown';
  updatedAt: string;
}

export interface TrafficSegment {
  linkId: string;
  region: string;
  roadType: string;
  speedKmh: number;
  status: 'smooth' | 'moderate' | 'congested';
  coordinates: [number, number][];
  updatedAt: string;
}

export interface TrafficSummaryResponse {
  updatedAt: string;
  detectors: TrafficDetectorPoint[];
  segments: TrafficSegment[];
  stats: {
    totalDetectors: number;
    smoothCount: number;
    moderateCount: number;
    congestedCount: number;
    avgSpeedKmh: number;
  };
  sourceStatus: 'live' | 'partial' | 'fallback';
}

export interface SpeedCamera {
  id: string;
  locationEn: string;
  locationTc: string;
  directionEn: string;
  directionTc: string;
  speedLimit: string;
  district: string;
  lat: number;
  lng: number;
}

export interface ArrivalAlertRule {
  id: string;
  mode: TransportMode;
  route: string;
  routeId?: string;
  bound?: string;
  serviceType?: string;
  region?: string;
  lineCode?: string;
  stopId: string;
  stopNameTc: string;
  stopNameEn: string;
  destTc: string;
  destEn: string;
  thresholdMinutes: number;
  enabled: boolean;
  fcmToken?: string;
  createdAt: string;
  lastTriggeredAt?: string;
  lastCheckedMinutes?: number | null;
}

export interface FirebaseClientConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  storageBucket: string;
  messagingSenderId: string;
  appId: string;
  vapidKey: string;
}

export interface DatasetHealthItem {
  id: string;
  name: string;
  provider: string;
  status: 'live' | 'loading' | 'degraded';
  itemCount?: number;
  lastUpdated?: string;
}

export type TrafficLevel = 'smooth' | 'moderate' | 'congested';

export interface RouteSegmentTraffic {
  fromSeq: number;
  toSeq: number;
  fromStopId: string;
  toStopId: string;
  distanceMeters: number;
  speedKmh: number;
  speedSource: 'detector' | 'district' | 'rail-live';
  detectorName?: string;
  status: TrafficLevel;
  baseMinutes: number;
  estimatedMinutes: number;
  delayMinutes: number;
  coordinates: [number, number][];
}

export interface LiveRouteVehicle {
  id: string;
  mode: TransportMode;
  route: string;
  direction: 'FORWARD' | 'REVERSE';
  directionLabelTc: string;
  directionLabelEn: string;
  progressRatio: number; // 0..1 along route geometry (0 = first stop, 1 = last stop)
  speedProgressPerSec: number; // smooth client animation delta per second along 0..1
  lat: number;
  lng: number;
  nextStopSeq: number;
  nextStopNameTc: string;
  nextStopNameEn: string;
  etaToNextStopMin: number;
  destTc: string;
  destEn: string;
  platform?: string;
  trainLength?: number;
  trafficStatus: TrafficLevel;
  isDelayed?: boolean;
}

export interface RouteLiveDynamicsResponse {
  routeId: string;
  mode: TransportMode;
  route: string;
  generatedAt: string;
  overallStatus: TrafficLevel;
  avgSpeedKmh: number;
  headwayMinutes: number | null;
  totalEstimatedMinutes: number;
  totalBaseMinutes: number;
  totalDelayMinutes: number;
  isDelayed: boolean;
  detectorCoverageCount: number;
  segments: RouteSegmentTraffic[];
  vehicles: LiveRouteVehicle[];
}

export type LocationSourceType = 'gps' | 'wifi-cellular' | 'network-ip' | 'manual-pin';

export type HeadingSourceType = 'compass' | 'gps-motion' | 'none';

export interface LiveUserPosition {
  lat: number;
  lng: number;
  accuracyMeters: number;
  speedMps: number | null;
  headingDeg: number | null; // 0..360 clockwise from true/magnetic North
  headingSource: HeadingSourceType;
  locationSource: LocationSourceType;
  timestamp: number;
}

export type PedestrianCrossingKind =
  | 'traffic_signals'
  | 'zebra'
  | 'footbridge'
  | 'subway'
  | 'crossing';

export interface PedestrianCrossingPoint {
  id: string;
  lat: number;
  lng: number;
  distanceFromStartMeters: number;
  kind: PedestrianCrossingKind;
  roadName?: string;
  signalRef?: string;
  audibleSignal?: boolean;
  tactilePaving?: boolean;
}

export interface WalkRouteStep {
  instruction: string;
  distanceMeters: number;
  name: string;
  kind?: 'sidewalk' | 'crossing' | 'footbridge' | 'subway' | 'arrive';
  location?: [number, number]; // [lat, lng]
}

export interface WalkRouteResponse {
  from: { lat: number; lng: number };
  to: { lat: number; lng: number };
  distanceMeters: number;
  durationMinutes: number;
  bearingDeg: number;
  coordinates: [number, number][];
  source: 'osrm-foot' | 'direct-line';
  steps: WalkRouteStep[];
  crossings?: PedestrianCrossingPoint[];
}

export interface MtrExitItem {
  id: string;
  stationCode: string;
  ref: string;
  landmarkTc: string;
  landmarkSc: string;
  landmarkEn: string;
  lat: number;
  lng: number;
  accessible: boolean;
}

export interface HkPlaceDestination {
  id: string;
  nameTc: string;
  nameEn: string;
  addressTc: string;
  addressEn: string;
  lat: number;
  lng: number;
  nearestMtrCode?: string;
  nearestMtrNameTc?: string;
  nearestMtrNameEn?: string;
  nearestMtrDistMeters?: number;
  nearestMtrPrimaryLine?: string;
  nearestExitRef?: string;
  nearestExitLandmarkTc?: string;
  nearestExitLandmarkEn?: string;
}



