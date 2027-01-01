import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowLeftRight,
  Bell,
  BellRing,
  Building2,
  Bus,
  Camera,
  ChevronRight,
  Clock,
  Compass,
  Footprints,
  Loader2,
  MapPin,
  Navigation,
  RefreshCw,
  Search,
  Ship,
  TrainFront,
  X,
} from 'lucide-react';
import type {
  HkPlaceDestination,
  Language,
  LiveUserPosition,
  MtrExitItem,
  RouteDetailResponse,
  RouteLiveDynamicsResponse,
  SearchResponse,
  StopEtaResponse,
  TrafficLevel,
  TransportMode,
  UnifiedRoute,
  UnifiedStop,
} from '../../shared/types';
import { MODE_META, UI_TEXT, getModeLabel, pickLang } from '../i18n';
import { api } from '../services/api';
import { LiveLineVisualizer } from './LiveLineVisualizer';
import { VehicleSideIcon } from './VehicleSideIcon';
import { bearingDeg, cardinalLabel, estimateWalkMinutes, haversineMeters, relativeAngleDeg } from '../utils/geo';

const SEG_TRAFFIC_COLOR: Record<TrafficLevel, string> = {
  smooth: '#10b981',
  moderate: '#f59e0b',
  congested: '#ef4444',
};

interface SearchAndRoutePanelProps {
  lang: Language;
  query: string;
  onQueryChange: (q: string) => void;
  onSearchInputFocus?: () => void;
  modeFilter: TransportMode | 'ALL';
  onModeFilterChange: (m: TransportMode | 'ALL') => void;
  searchResult: SearchResponse | null;
  placeResults?: HkPlaceDestination[];
  isSearching: boolean;
  nearbyStops: UnifiedStop[] | null;
  isLocating: boolean;
  userPosition: LiveUserPosition | null;
  walkTarget: UnifiedStop | null;
  onStartWalkToStop: (stop: UnifiedStop) => void;
  onStartArToStop: (stop: UnifiedStop) => void;
  onSelectPlaceDestination: (place: HkPlaceDestination, openAr: boolean) => void;
  onFindNearby: () => void;
  onClearNearby: () => void;
  routeDetail: RouteDetailResponse | null;
  routeDynamics: RouteLiveDynamicsResponse | null;
  isLoadingDynamics: boolean;
  showDynamicRouteTraffic: boolean;
  onToggleDynamicRouteTraffic: () => void;
  isLoadingRoute: boolean;
  selectedStop: UnifiedStop | null;
  destinationStop: UnifiedStop | null;
  onSelectDestinationStop: (stop: UnifiedStop | null) => void;
  stopEta: StopEtaResponse | null;
  isLoadingEta: boolean;
  etaUpdatedAt: number;
  onRefreshEta: () => void;
  onSelectRoute: (route: UnifiedRoute) => void;
  onSelectRouteById: (routeId: string) => void;
  onSelectStop: (stop: UnifiedStop) => void;
  onClearSelection: () => void;
  onCreateAlert: (thresholdMinutes: number) => Promise<void>;
  hasAlertForCurrent: boolean;
  mtrExits?: MtrExitItem[];
  onFocusMtrExit?: (exit: MtrExitItem) => void;
  onNavigateMtrExit?: (exit: MtrExitItem, openAr: boolean) => void;
}

const MODE_OPTIONS: (TransportMode | 'ALL')[] = ['ALL', 'KMB', 'CTB', 'MTR', 'LRT', 'GMB', 'FERRY'];

const QUICK_CHIPS: { label: string; routeId: string; color: string }[] = [
  { label: '觀塘綫 KTL', routeId: 'MTR:KTL', color: '#00A040' },
  { label: '荃灣綫 TWL', routeId: 'MTR:TWL', color: '#E2231A' },
  { label: '港島綫 ISL', routeId: 'MTR:ISL', color: '#0071CE' },
  { label: '機場快綫 AEL', routeId: 'MTR:AEL', color: '#00888A' },
  { label: '東涌綫 TCL', routeId: 'MTR:TCL', color: '#F7943E' },
  { label: '東鐵綫 EAL', routeId: 'MTR:EAL', color: '#53B7E8' },
  { label: '屯馬綫 TML', routeId: 'MTR:TML', color: '#9A3B26' },
  { label: '將軍澳綫 TKL', routeId: 'MTR:TKL', color: '#7D499D' },
  { label: '南港島綫 SIL', routeId: 'MTR:SIL', color: '#B5BD00' },
  { label: '迪士尼綫 DRL', routeId: 'MTR:DRL', color: '#F173AC' },
  { label: '九巴 1A', routeId: 'KMB:1A:O:1', color: '#E31E24' },
  { label: '九巴 968', routeId: 'KMB:968:O:1', color: '#E31E24' },
  { label: '城巴 A21', routeId: 'CTB:A21:O', color: '#D97706' },
  { label: '城巴 720', routeId: 'CTB:720:O', color: '#D97706' },
  { label: '輕鐵 505', routeId: 'LRT:505:1', color: '#CA8A04' },
  { label: '中環↔榕樹灣', routeId: 'FERRY:2:outbound', color: '#0284C7' },
];

function ModeIcon({ mode, className = 'w-3.5 h-3.5' }: { mode: TransportMode; className?: string }) {
  if (mode === 'MTR' || mode === 'LRT') return <TrainFront className={className} />;
  if (mode === 'FERRY') return <Ship className={className} />;
  return <Bus className={className} />;
}

/**
 * Isolated 1-second countdown leaf component so ticking the ETA timer NEVER re-renders <App>, <TransitMap3D>, or the stop list!
 */
function EtaCountdownSpan({ updatedAt, intervalSec = 20 }: { updatedAt: number; intervalSec?: number }) {
  const [left, setLeft] = useState(() =>
    Math.max(1, intervalSec - Math.floor((Date.now() - updatedAt) / 1000)),
  );

  useEffect(() => {
    const sync = () => {
      const elapsed = Math.floor((Date.now() - updatedAt) / 1000);
      setLeft(Math.max(1, intervalSec - (elapsed % intervalSec)));
    };
    sync();
    const timer = window.setInterval(sync, 1000);
    return () => window.clearInterval(timer);
  }, [updatedAt, intervalSec]);

  return <span className="tabular-nums">{left}s</span>;
}

function MtrStationExitsDirectory({
  stationCode,
  lang,
  mtrExits = [],
  onFocusMtrExit,
  onNavigateMtrExit,
}: {
  stationCode: string;
  lang: Language;
  mtrExits?: MtrExitItem[];
  onFocusMtrExit?: (exit: MtrExitItem) => void;
  onNavigateMtrExit?: (exit: MtrExitItem, openAr: boolean) => void;
}) {
  const exits = mtrExits.filter((ex) => ex.stationCode === stationCode);
  if (exits.length === 0) return null;

  return (
    <div className="rounded-xl bg-white dark:bg-slate-900 border border-emerald-500/35 dark:border-emerald-500/30 shadow-sm overflow-hidden">
      <div className="px-3 py-2 bg-emerald-950/90 text-white flex items-center justify-between gap-2 border-b border-emerald-500/25">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="inline-flex items-center justify-center px-1.5 py-0.5 rounded bg-[#065f46] border border-[#facc15] text-[#fefce8] text-[10px] font-black shrink-0">
            EXIT
          </span>
          <span className="text-xs font-extrabold truncate">
            {lang === 'en'
              ? `Station Exits & Landmarks (${exits.length})`
              : lang === 'zh-CN'
                ? `港铁站出入口及地标 (${exits.length})`
                : `港鐵站出入口及地標 (${exits.length})`}
          </span>
        </div>
        <span className="text-[10px] text-emerald-200/85 shrink-0">
          {lang === 'en' ? 'Tap to locate on 3D Map' : '點選聚焦 3D 地圖'}
        </span>
      </div>

      <div className="p-2 max-h-[210px] overflow-y-auto custom-scroll grid grid-cols-1 gap-1.5">
        {exits.map((ex) => {
          const lm = pickLang(lang, ex.landmarkTc, ex.landmarkSc, ex.landmarkEn);
          return (
            <div
              key={ex.id}
              className="flex items-center justify-between gap-1.5 px-2 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-800/75 hover:bg-emerald-50/70 dark:hover:bg-emerald-950/35 border border-slate-200/70 dark:border-slate-700/70 transition"
            >
              <button
                type="button"
                onClick={() => onFocusMtrExit?.(ex)}
                className="flex items-center gap-2 min-w-0 flex-1 text-left cursor-pointer"
                title={lang === 'en' ? 'Locate exit on 3D map' : '在 3D 地圖聚焦此出口及地標'}
              >
                <span className="min-w-[36px] px-1.5 py-0.5 rounded-md bg-[#065f46] border border-[#facc15] text-[#fefce8] text-[11px] font-black text-center shrink-0 shadow-xs">
                  {ex.ref}
                  {ex.accessible ? '♿' : ''}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-bold text-slate-900 dark:text-slate-100 truncate">
                    {lm || (lang === 'en' ? `Exit ${ex.ref} Street Entrance` : `${ex.ref} 出口地面出入口`)}
                  </div>
                  {lang !== 'en' && ex.landmarkEn && (
                    <div className="text-[10px] text-slate-400 dark:text-slate-400 truncate">
                      {ex.landmarkEn}
                    </div>
                  )}
                </div>
              </button>

              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => onNavigateMtrExit?.(ex, false)}
                  className="p-1.5 rounded-md bg-sky-500/15 text-sky-600 dark:text-sky-300 hover:bg-sky-500 hover:text-white transition cursor-pointer"
                  title={lang === 'en' ? `Walk to Exit ${ex.ref}` : `步行導航至 ${ex.ref} 出口`}
                >
                  <Footprints className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => onNavigateMtrExit?.(ex, true)}
                  className="px-1.5 py-1 rounded-md bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border border-emerald-500/35 hover:bg-emerald-500 hover:text-slate-950 text-[10px] font-black inline-flex items-center gap-0.5 transition cursor-pointer"
                  title={lang === 'en' ? `AR Guide to Exit ${ex.ref}` : `AR 實景導航至 ${ex.ref} 出口`}
                >
                  <Camera className="w-3 h-3" />
                  <span>AR</span>
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function SearchAndRoutePanel({
  lang,
  query,
  onQueryChange,
  onSearchInputFocus,
  modeFilter,
  onModeFilterChange,
  searchResult,
  placeResults = [],
  isSearching,
  nearbyStops,
  isLocating,
  userPosition,
  walkTarget,
  onStartWalkToStop,
  onStartArToStop,
  onSelectPlaceDestination,
  onFindNearby,
  onClearNearby,
  routeDetail,
  routeDynamics,
  isLoadingDynamics,
  showDynamicRouteTraffic,
  onToggleDynamicRouteTraffic,
  isLoadingRoute,
  selectedStop,
  destinationStop,
  onSelectDestinationStop,
  stopEta,
  isLoadingEta,
  etaUpdatedAt,
  onRefreshEta,
  onSelectRoute,
  onSelectRouteById,
  onSelectStop,
  onClearSelection,
  onCreateAlert,
  hasAlertForCurrent,
  mtrExits = [],
  onFocusMtrExit,
  onNavigateMtrExit,
}: SearchAndRoutePanelProps) {
  const t = UI_TEXT[lang];
  const [alertMenuOpen, setAlertMenuOpen] = useState(false);
  const [savingAlert, setSavingAlert] = useState(false);

  const handleAddAlert = async (mins: number) => {
    setSavingAlert(true);
    try {
      await onCreateAlert(mins);
      setAlertMenuOpen(false);
    } finally {
      setSavingAlert(false);
    }
  };

  // --- VIEW 1: ACTIVE ROUTE DETAIL & LIVE STOP ETAs ---
  if (routeDetail || isLoadingRoute) {
    return (
      <div className="flex flex-col h-full min-h-0">
        {/* Top Back Bar */}
        <div className="flex items-center justify-between gap-2 px-4 py-2.5 border-b border-slate-200/80 dark:border-slate-800 shrink-0">
          <button
            type="button"
            onClick={onClearSelection}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white transition cursor-pointer py-1"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>{t.backToSearch}</span>
          </button>

          {routeDetail?.oppositeRoute && (
            <button
              type="button"
              onMouseEnter={() => api.prefetchRouteDetail(routeDetail.oppositeRoute!.id)}
              onTouchStart={() => api.prefetchRouteDetail(routeDetail.oppositeRoute!.id)}
              onClick={() => onSelectRoute(routeDetail.oppositeRoute!)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 transition cursor-pointer"
            >
              <ArrowLeftRight className="w-3.5 h-3.5" />
              <span>{t.reverseDir}</span>
            </button>
          )}
        </div>

        {isLoadingRoute && !routeDetail ? (
          <div className="flex-1 flex flex-col items-center justify-center gap-3 p-8 text-slate-500">
            <Loader2 className="w-7 h-7 animate-spin text-sky-500" />
            <p className="text-sm font-medium">正在載入實時路線與道路軌跡...</p>
          </div>
        ) : routeDetail ? (
          <div className="flex-1 overflow-y-auto custom-scroll">
            {/* Route Brand Banner */}
            <div
              className="px-4 py-3.5 text-white relative overflow-hidden"
              style={{
                background: `linear-gradient(135deg, ${routeDetail.route.color} 0%, #0f172a 140%)`,
              }}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-black/25 backdrop-blur-sm text-[11px] font-bold tracking-wide">
                      <ModeIcon mode={routeDetail.route.mode} className="w-3 h-3" />
                      {routeDetail.route.operator}
                    </span>
                    <span className="text-2xl font-black tracking-tight tabular-nums leading-none">
                      {routeDetail.route.route}
                    </span>
                    {routeDetail.fare && (
                      <span className="px-2 py-0.5 rounded-full bg-white/20 text-[11px] font-semibold tabular-nums">
                        {routeDetail.fare}
                      </span>
                    )}
                  </div>
                  <div className="mt-2 text-sm font-bold leading-snug">
                    {pickLang(lang, routeDetail.route.origTc, routeDetail.route.origSc, routeDetail.route.origEn)}
                    <span className="mx-1.5 opacity-75">→</span>
                    {pickLang(lang, routeDetail.route.destTc, routeDetail.route.destSc, routeDetail.route.destEn)}
                  </div>
                  <div className="mt-1.5 flex items-center gap-2.5 text-[11px] text-white/85 flex-wrap">
                    <span>
                      {routeDetail.stops.length} {t.stopsCount}
                    </span>
                    <span>•</span>
                    <span>
                      {routeDetail.geometrySource === 'hktd-geojson'
                        ? t.roadSnapped
                        : routeDetail.geometrySource === 'mtr-track'
                          ? t.railTrack
                          : t.stopLinked}
                    </span>
                    {routeDetail.route.description && (
                      <>
                        <span>•</span>
                        <span>{routeDetail.route.description}</span>
                      </>
                    )}
                  </div>
                </div>
              </div>

              {/* Variants selector if KMB has multiple service types */}
              {routeDetail.variants && routeDetail.variants.length > 1 && (
                <div className="mt-2.5 flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                  {routeDetail.variants.map((v) => {
                    const active = v.id === routeDetail.route.id;
                    return (
                      <button
                        key={v.id}
                        type="button"
                        onClick={() => onSelectRoute(v)}
                        className={`px-2 py-0.5 rounded text-[11px] font-semibold transition cursor-pointer shrink-0 ${
                          active
                            ? 'bg-white text-slate-900'
                            : 'bg-black/25 text-white/90 hover:bg-black/40'
                        }`}
                      >
                        班次 {v.serviceType || v.bound}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Visual Live Line Diagram + Dynamic Traffic & Journey Time Estimator */}
            <LiveLineVisualizer
              lang={lang}
              routeDetail={routeDetail}
              routeDynamics={routeDynamics}
              isLoadingDynamics={isLoadingDynamics}
              showDynamicRouteTraffic={showDynamicRouteTraffic}
              onToggleDynamicRouteTraffic={onToggleDynamicRouteTraffic}
              selectedStop={selectedStop}
              destinationStop={destinationStop}
              onSelectStop={onSelectStop}
              onSelectDestinationStop={onSelectDestinationStop}
              activeEtas={stopEta?.etas ?? []}
            />

            {/* Live ETA Hero Card for Selected Stop */}
            <div className="p-3.5 border-b border-slate-200/80 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/60">
              {selectedStop ? (
                <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden">
                  <div className="px-3.5 py-2.5 flex items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span
                          className="w-5 h-5 rounded-full text-[10px] font-extrabold text-white flex items-center justify-center shrink-0"
                          style={{ backgroundColor: routeDetail.route.color }}
                        >
                          {selectedStop.seq ?? '•'}
                        </span>
                        <h3 className="font-bold text-sm text-slate-900 dark:text-white truncate">
                          {pickLang(lang, selectedStop.nameTc, selectedStop.nameSc, selectedStop.nameEn)}
                        </h3>
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 flex items-center gap-1.5">
                        <Clock className="w-3 h-3" />
                        <span>
                          {t.liveEta} · <EtaCountdownSpan updatedAt={etaUpdatedAt} />
                        </span>
                      </p>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => onStartWalkToStop(selectedStop)}
                        className={`inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                          walkTarget?.stopId === selectedStop.stopId && walkTarget?.mode === selectedStop.mode
                            ? 'bg-sky-600 text-white shadow-sm'
                            : 'bg-sky-50 dark:bg-sky-950/70 text-sky-700 dark:text-sky-300 border border-sky-300/60 dark:border-sky-800 hover:bg-sky-100'
                        }`}
                        title="實時 GPS 步行導航至此上車位置"
                      >
                        <Footprints className="w-3.5 h-3.5" />
                        <span className="hidden sm:inline">步行</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => onStartArToStop(selectedStop)}
                        className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-400 hover:to-teal-400 text-slate-950 text-xs font-black shadow-sm transition cursor-pointer"
                        title="開啟 AR 實景鏡頭步行導航至此站"
                      >
                        <Camera className="w-3.5 h-3.5" />
                        <span>AR</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setAlertMenuOpen((v) => !v)}
                        className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                          hasAlertForCurrent
                            ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30'
                            : 'bg-slate-900 dark:bg-sky-500 text-white hover:bg-slate-800 shadow-sm'
                        }`}
                        title={t.setAlert}
                      >
                        {hasAlertForCurrent ? <BellRing className="w-3.5 h-3.5" /> : <Bell className="w-3.5 h-3.5" />}
                        <span className="hidden sm:inline">{t.setAlert}</span>
                      </button>

                      <button
                        type="button"
                        onClick={onRefreshEta}
                        disabled={isLoadingEta}
                        className="p-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 transition cursor-pointer"
                        title={t.refreshNow}
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${isLoadingEta ? 'animate-spin' : ''}`} />
                      </button>
                    </div>
                  </div>

                  {/* Quick Arrival Alert Threshold Picker */}
                  {alertMenuOpen && (
                    <div className="px-3.5 py-2.5 bg-sky-50 dark:bg-sky-950/50 border-b border-sky-200/70 dark:border-sky-800/60 flex items-center justify-between gap-2 flex-wrap">
                      <span className="text-xs font-semibold text-sky-900 dark:text-sky-200">
                        提前幾分鐘推送提醒 (FCM/PWA)？
                      </span>
                      <div className="flex items-center gap-1.5">
                        {[3, 5, 10].map((m) => (
                          <button
                            key={m}
                            type="button"
                            disabled={savingAlert}
                            onClick={() => void handleAddAlert(m)}
                            className="px-2.5 py-1 rounded-md bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold transition cursor-pointer disabled:opacity-50"
                          >
                            {m} 分鐘
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Delay Banner */}
                  {stopEta?.isDelayed && (
                    <div className="px-3.5 py-2 bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 text-xs font-semibold flex items-center gap-1.5">
                      <AlertTriangle className="w-4 h-4 shrink-0" />
                      <span>{t.delayed}</span>
                    </div>
                  )}

                  {/* ETA Rows */}
                  <div className="p-3">
                    {isLoadingEta && !stopEta ? (
                      <div className="flex items-center gap-2 text-xs text-slate-500 py-3 justify-center">
                        <Loader2 className="w-4 h-4 animate-spin text-sky-500" />
                        <span>正在讀取香港政府實時數據...</span>
                      </div>
                    ) : stopEta && stopEta.byDirection && Object.keys(stopEta.byDirection).length > 0 ? (
                      <div className="space-y-3">
                        {Object.entries(stopEta.byDirection).map(([dirTitle, list]) => (
                          <div key={dirTitle}>
                            <div className="text-[11px] font-bold text-slate-500 dark:text-slate-400 mb-1.5 flex items-center justify-between">
                              <span>{dirTitle}</span>
                            </div>
                            <div className="space-y-1.5">
                              {list.slice(0, 4).map((item, i) => (
                                <div
                                  key={`${dirTitle}-${i}`}
                                  className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-800/70"
                                >
                                  <div className="flex items-center gap-2 min-w-0">
                                    {item.route && routeDetail.route.mode === 'LRT' && (
                                      <span className="px-1.5 py-0.5 rounded bg-amber-400 text-slate-950 text-[11px] font-black">
                                        {item.route}
                                      </span>
                                    )}
                                    {item.platform && (
                                      <span className="px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 text-[10px] font-bold">
                                        {item.platform}號台
                                      </span>
                                    )}
                                    <span className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
                                      往 {pickLang(lang, item.destTc, item.destSc, item.destEn)}
                                    </span>
                                    {item.trainLength && (
                                      <span className="text-[10px] text-slate-400">({item.trainLength}卡)</span>
                                    )}
                                  </div>
                                  <span
                                    className={`text-sm font-black tabular-nums shrink-0 ${
                                      item.minutes !== null && item.minutes <= 2
                                        ? 'text-emerald-600 dark:text-emerald-400'
                                        : 'text-slate-900 dark:text-white'
                                    }`}
                                  >
                                    {lang === 'en' ? item.timeTextEn : item.timeTextTc}
                                  </span>
                                </div>
                              ))}
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : stopEta && stopEta.etas.length > 0 ? (
                      <div className="grid grid-cols-1 gap-1.5">
                        {stopEta.etas.slice(0, 4).map((item, idx) => (
                          <div
                            key={idx}
                            className={`flex items-center justify-between gap-2 px-3 py-2 rounded-lg ${
                              idx === 0
                                ? 'bg-slate-900 dark:bg-slate-800 text-white'
                                : 'bg-slate-50 dark:bg-slate-800/50 text-slate-800 dark:text-slate-100'
                            }`}
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <span className="text-[11px] font-bold opacity-75">第 {idx + 1} 班</span>
                                <span className="text-xs font-semibold truncate">
                                  往 {pickLang(lang, item.destTc, item.destSc, item.destEn)}
                                </span>
                              </div>
                              {(item.remarkTc || item.remarkEn) && (
                                <div className="text-[10px] opacity-75 mt-0.5 truncate">
                                  {pickLang(lang, item.remarkTc, item.remarkSc, item.remarkEn)}
                                </div>
                              )}
                            </div>
                            <div className="text-right shrink-0">
                              <div
                                className={`font-black tabular-nums ${
                                  idx === 0
                                    ? item.minutes !== null && item.minutes <= 2
                                      ? 'text-emerald-400 text-base'
                                      : 'text-amber-300 text-base'
                                    : 'text-sm'
                                }`}
                              >
                                {lang === 'en' ? item.timeTextEn : item.timeTextTc}
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-xs text-slate-500 dark:text-slate-400 text-center py-2.5">
                        {t.noLiveEta}
                      </p>
                    )}
                  </div>
                </div>
              ) : (
                <div className="text-xs text-slate-500 dark:text-slate-400 text-center py-2">
                  {t.selectStopHint}
                </div>
              )}

              {selectedStop?.mode === 'MTR' && (
                <div className="mt-3">
                  <MtrStationExitsDirectory
                    stationCode={selectedStop.stopId}
                    lang={lang}
                    mtrExits={mtrExits}
                    onFocusMtrExit={onFocusMtrExit}
                    onNavigateMtrExit={onNavigateMtrExit}
                  />
                </div>
              )}
            </div>

            {/* Interactive Stop Sequence Timeline with Inline Segment Speed & Live Vehicles */}
            <div className="px-3.5 py-3">
              <div className="flex items-center justify-between mb-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                  沿線車站與路段車速 ({routeDetail.stops.length})
                </span>
                <span className="text-[10px] text-slate-400">點擊設為上車站</span>
              </div>
              <div className="relative space-y-0.5">
                {routeDetail.stops.map((stop, idx) => {
                  const isSelected =
                    selectedStop?.stopId === stop.stopId && selectedStop?.mode === stop.mode;
                  const isDest =
                    destinationStop?.stopId === stop.stopId && destinationStop?.mode === stop.mode;
                  const isLast = idx === routeDetail.stops.length - 1;

                  const prevSeg = idx > 0 ? routeDynamics?.segments[idx - 1] : undefined;
                  const nextSeg = !isLast ? routeDynamics?.segments[idx] : undefined;
                  const prevLineColor = prevSeg ? SEG_TRAFFIC_COLOR[prevSeg.status] : routeDetail.route.color;
                  const nextLineColor = nextSeg ? SEG_TRAFFIC_COLOR[nextSeg.status] : routeDetail.route.color;

                  // Live vehicles currently traveling on the segment right after this stop!
                  const segVehicles = (routeDynamics?.vehicles ?? []).filter(
                    (v) =>
                      (v.direction === 'FORWARD' && v.nextStopSeq === (routeDetail.stops[idx + 1]?.seq ?? idx + 2)) ||
                      (v.direction === 'REVERSE' && v.nextStopSeq === (stop.seq ?? idx + 1) && !isLast),
                  );

                  return (
                    <div key={`${stop.id}-${idx}`} className="hk-virtual-row">
                      <div
                        className={`w-full flex items-center gap-3 px-2.5 py-2 rounded-xl transition ${
                          isSelected
                            ? 'bg-sky-50 dark:bg-sky-950/60 ring-1 ring-sky-400/60'
                            : isDest
                              ? 'bg-violet-50 dark:bg-violet-950/50 ring-1 ring-violet-400/60'
                              : 'hover:bg-slate-100 dark:hover:bg-slate-800/70'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => onSelectStop(stop)}
                          className="flex items-center gap-3 flex-1 min-w-0 text-left cursor-pointer"
                        >
                          <div className="relative flex flex-col items-center self-stretch justify-center w-6 shrink-0">
                            {idx > 0 && (
                              <span
                                className="absolute top-0 bottom-1/2 w-1 rounded-full"
                                style={{ backgroundColor: prevLineColor, opacity: 0.85 }}
                              />
                            )}
                            {!isLast && (
                              <span
                                className="absolute top-1/2 bottom-0 w-1 rounded-full"
                                style={{ backgroundColor: nextLineColor, opacity: 0.85 }}
                              />
                            )}
                            <span
                              className={`relative z-10 w-5 h-5 rounded-full text-[10px] font-extrabold flex items-center justify-center transition ${
                                isSelected
                                  ? 'scale-110 bg-sky-600 text-white shadow'
                                  : isDest
                                    ? 'scale-110 bg-violet-600 text-white shadow'
                                    : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-2'
                              }`}
                              style={{
                                borderColor: isSelected || isDest ? '#ffffff' : nextLineColor,
                              }}
                            >
                              {stop.seq ?? idx + 1}
                            </span>
                          </div>

                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <span
                                className={`text-sm truncate ${
                                  isSelected || isDest
                                    ? 'font-bold text-slate-950 dark:text-white'
                                    : 'font-medium text-slate-800 dark:text-slate-200'
                                }`}
                              >
                                {pickLang(lang, stop.nameTc, stop.nameSc, stop.nameEn)}
                              </span>
                              {isSelected && (
                                <span className="px-1.5 py-0.2 rounded bg-sky-600 text-white text-[9.5px] font-bold shrink-0">
                                  上車
                                </span>
                              )}
                              {isDest && (
                                <span className="px-1.5 py-0.2 rounded bg-violet-600 text-white text-[9.5px] font-bold shrink-0">
                                  目的
                                </span>
                              )}
                            </div>
                            {lang !== 'en' && (
                              <div className="text-[11px] text-slate-400 dark:text-slate-500 truncate">
                                {stop.nameEn}
                              </div>
                            )}
                          </div>
                        </button>

                        {!isSelected && (
                          <button
                            type="button"
                            onClick={() => onSelectDestinationStop(isDest ? null : stop)}
                            className={`px-2 py-0.5 rounded-md text-[10px] font-bold shrink-0 transition cursor-pointer ${
                              isDest
                                ? 'bg-violet-600 text-white'
                                : 'bg-slate-100 dark:bg-slate-800 text-slate-500 hover:bg-violet-100 hover:text-violet-700 dark:hover:bg-violet-950'
                            }`}
                          >
                            {isDest ? '已選終點' : '設為終點'}
                          </button>
                        )}
                      </div>

                      {/* Segment live traffic speed + active vehicles traveling between this stop and next */}
                      {!isLast && nextSeg && (
                        <div className="flex items-center gap-2 pl-5 py-0.5">
                          <span
                            className="w-1 self-stretch rounded-full shrink-0 ml-0.5"
                            style={{ backgroundColor: nextLineColor }}
                          />
                          <div className="flex items-center gap-1.5 flex-wrap py-0.5">
                            <span
                              className="text-[10px] font-bold tabular-nums px-1.5 py-0.5 rounded-md"
                              style={{
                                backgroundColor: `${nextLineColor}18`,
                                color: nextLineColor,
                              }}
                            >
                              ~{nextSeg.estimatedMinutes}分 · {nextSeg.speedKmh}km/h
                              {nextSeg.delayMinutes >= 0.6 ? ` (+${nextSeg.delayMinutes}分)` : ''}
                            </span>

                            {segVehicles.map((v) => (
                              <span
                                key={v.id}
                                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-slate-900 text-white text-[10px] font-bold shadow-xs"
                              >
                                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                                <VehicleSideIcon
                                  mode={v.mode}
                                  accentColor={routeDetail?.route.color}
                                  facingLeft={v.direction === 'REVERSE'}
                                  width={18}
                                  height={11}
                                />
                                <span>
                                  {v.direction === 'REVERSE' ? '◀' : '▶'} {v.etaToNextStopMin < 0.7 ? '進站' : `${Math.round(v.etaToNextStopMin)}m`}
                                </span>
                              </span>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        ) : null}
      </div>
    );
  }

  // --- VIEW 2: STANDALONE STOP ALL-ROUTES ETA BOARD ---
  if (selectedStop && !routeDetail) {
    // Group ETAs by route+direction
    const grouped = new Map<string, { route: string; operator: string; destTc: string; destEn: string; direction?: string; items: typeof stopEta extends null ? never : NonNullable<StopEtaResponse>['etas'] }>();
    for (const e of stopEta?.etas ?? []) {
      const k = `${e.route || selectedStop.mode}:${e.direction || ''}:${e.destTc}`;
      if (!grouped.has(k)) {
        grouped.set(k, {
          route: e.route || selectedStop.lineCode || selectedStop.mode,
          operator: e.operator || selectedStop.mode,
          destTc: e.destTc,
          destEn: e.destEn,
          direction: e.direction,
          items: [],
        });
      }
      grouped.get(k)!.items.push(e);
    }

    return (
      <div className="flex flex-col h-full min-h-0">
        <div className="flex items-center justify-between gap-2 px-4 py-2.5 border-b border-slate-200/80 dark:border-slate-800 shrink-0">
          <button
            type="button"
            onClick={onClearSelection}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>{t.backToSearch}</span>
          </button>
          <button
            type="button"
            onClick={onRefreshEta}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoadingEta ? 'animate-spin' : ''}`} />
            <EtaCountdownSpan updatedAt={etaUpdatedAt} />
          </button>
        </div>

        <div className="px-4 py-3.5 bg-slate-900 text-white shrink-0">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span
                className="px-2 py-0.5 rounded text-[11px] font-bold"
                style={{ backgroundColor: MODE_META[selectedStop.mode].hex }}
              >
                {getModeLabel(selectedStop.mode, lang)}
              </span>
              <span className="text-[11px] text-slate-400 font-mono">#{selectedStop.stopId}</span>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => onStartWalkToStop(selectedStop)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 text-xs font-extrabold cursor-pointer transition"
              >
                <Footprints className="w-3.5 h-3.5" />
                <span>步行</span>
              </button>
              <button
                type="button"
                onClick={() => onStartArToStop(selectedStop)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-gradient-to-r from-emerald-400 to-teal-400 hover:from-emerald-300 hover:to-teal-300 text-slate-950 text-xs font-black cursor-pointer transition"
              >
                <Camera className="w-3.5 h-3.5" />
                <span>AR 實景</span>
              </button>
            </div>
          </div>
          <h2 className="text-lg font-extrabold mt-1.5 leading-tight">
            {pickLang(lang, selectedStop.nameTc, selectedStop.nameSc, selectedStop.nameEn)}
          </h2>
          <p className="text-xs text-slate-300 mt-0.5">{selectedStop.nameEn}</p>
        </div>

        <div className="flex-1 overflow-y-auto custom-scroll p-3.5 space-y-2.5">
          {selectedStop.mode === 'MTR' && (
            <MtrStationExitsDirectory
              stationCode={selectedStop.stopId}
              lang={lang}
              mtrExits={mtrExits}
              onFocusMtrExit={onFocusMtrExit}
              onNavigateMtrExit={onNavigateMtrExit}
            />
          )}

          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
            {t.allRoutesAtStop}
          </div>

          {isLoadingEta && !stopEta ? (
            <div className="flex items-center justify-center gap-2 py-10 text-slate-500 text-sm">
              <Loader2 className="w-5 h-5 animate-spin text-sky-500" />
              <span>正在讀取實時到站資料...</span>
            </div>
          ) : grouped.size > 0 ? (
            Array.from(grouped.values()).map((g, idx) => (
              <div
                key={idx}
                className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="px-2.5 py-1 rounded-lg text-sm font-black text-white shrink-0 tabular-nums"
                      style={{ backgroundColor: MODE_META[selectedStop.mode].hex }}
                    >
                      {g.route}
                    </span>
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-slate-900 dark:text-white truncate">
                        往 {lang === 'en' ? g.destEn : g.destTc}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {g.operator} {g.items[0]?.platform ? `· ${g.items[0].platform}號月台` : ''}
                      </div>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="text-base font-black text-sky-600 dark:text-sky-400 tabular-nums">
                      {lang === 'en' ? g.items[0].timeTextEn : g.items[0].timeTextTc}
                    </div>
                    {g.items[1] && (
                      <div className="text-[11px] text-slate-400 tabular-nums">
                        下班: {lang === 'en' ? g.items[1].timeTextEn : g.items[1].timeTextTc}
                      </div>
                    )}
                  </div>
                </div>
                <div className="mt-2 pt-2 border-t border-slate-100 dark:border-slate-800 flex justify-end">
                  <button
                    type="button"
                    onClick={() => {
                      if (selectedStop.mode === 'MTR') {
                        onSelectRouteById(`MTR:${g.route}`);
                      } else if (selectedStop.mode === 'KMB') {
                        onSelectRouteById(`KMB:${g.route}:${g.direction || 'O'}:1`);
                      } else if (selectedStop.mode === 'CTB') {
                        onSelectRouteById(`CTB:${g.route}:${g.direction || 'O'}`);
                      } else if (selectedStop.mode === 'LRT') {
                        onSelectRouteById(`LRT:${g.route}:1`);
                      } else if (selectedStop.mode === 'FERRY') {
                        onSelectRouteById(`FERRY:${g.route.replace('HKKF-', '')}:outbound`);
                      }
                    }}
                    className="inline-flex items-center gap-1 text-xs font-bold text-sky-600 dark:text-sky-400 hover:underline cursor-pointer"
                  >
                    <Navigation className="w-3.5 h-3.5" />
                    <span>{t.viewOnMap}</span>
                  </button>
                </div>
              </div>
            ))
          ) : (
            <div className="p-6 text-center rounded-xl bg-slate-50 dark:bg-slate-900 border border-dashed border-slate-300 dark:border-slate-700">
              <p className="text-xs text-slate-500">{t.noLiveEta}</p>
              {selectedStop.lines && selectedStop.lines.length > 0 && (
                <div className="mt-3 flex flex-wrap gap-1.5 justify-center">
                  {selectedStop.lines.map((ln) => (
                    <button
                      key={ln}
                      type="button"
                      onClick={() => {
                        if (selectedStop.mode === 'MTR') onSelectRouteById(`MTR:${ln}`);
                        else if (selectedStop.mode === 'KMB') onSelectRouteById(`KMB:${ln}:O:1`);
                        else if (selectedStop.mode === 'CTB') onSelectRouteById(`CTB:${ln}:O`);
                        else if (selectedStop.mode === 'LRT') onSelectRouteById(`LRT:${ln}:1`);
                        else if (selectedStop.mode === 'FERRY') onSelectRouteById(`FERRY:${ln}:outbound`);
                      }}
                      className="px-2.5 py-1 rounded-lg bg-slate-200 dark:bg-slate-800 text-xs font-bold text-slate-800 dark:text-slate-100 hover:bg-sky-500 hover:text-white transition cursor-pointer"
                    >
                      查看路線 {ln}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    );
  }

  // --- VIEW 3: UNIFIED SEARCH & NEARBY ---
  return (
    <div className="flex flex-col h-full min-h-0">
      {/* Search Bar & Mode Filter */}
      <div className="p-3.5 pb-2.5 border-b border-slate-200/80 dark:border-slate-800 shrink-0 space-y-2.5">
        <div className="flex items-center gap-2">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={query}
              onFocus={() => onSearchInputFocus?.()}
              onChange={(e) => {
                onClearNearby();
                onQueryChange(e.target.value);
              }}
              placeholder={t.searchPlaceholder}
              className="w-full pl-9 pr-8 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800/90 text-[16px] md:text-sm font-medium text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-sky-500 transition select-text"
            />
            {query && (
              <button
                type="button"
                onClick={() => onQueryChange('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-full text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer"
                aria-label="Clear search"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={onFindNearby}
            disabled={isLocating}
            className={`shrink-0 inline-flex items-center gap-1.5 px-3 py-2.5 rounded-xl text-xs font-bold transition cursor-pointer ${
              nearbyStops
                ? 'bg-sky-600 text-white shadow-sm'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700'
            }`}
            title={t.nearby}
          >
            {isLocating ? <Loader2 className="w-4 h-4 animate-spin" /> : <Compass className="w-4 h-4" />}
            <span className="hidden sm:inline">{isLocating ? t.locating : t.nearby}</span>
          </button>
        </div>

        {/* Mode Filter Chips (single-row horizontal swipe on mobile to save vertical space; wrap on iPad/Desktop) */}
        <div className="flex items-center flex-nowrap overflow-x-auto no-scrollbar touch-pan-x md:flex-wrap gap-1.5 pb-0.5">
          {MODE_OPTIONS.map((m) => {
            const active = modeFilter === m;
            return (
              <button
                key={m}
                type="button"
                onClick={() => onModeFilterChange(m)}
                className={`px-3 py-1.5 md:px-2.5 md:py-1 rounded-lg text-xs md:text-[11.5px] font-bold transition shrink-0 cursor-pointer touch-manipulation ${
                  active
                    ? 'bg-slate-900 dark:bg-sky-500 text-white shadow-sm'
                    : 'bg-slate-100 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                {m === 'ALL' ? t.allModes : getModeLabel(m, lang)}
              </button>
            );
          })}
        </div>
      </div>

      {/* Scrollable Results */}
      <div className="flex-1 overflow-y-auto custom-scroll p-3.5 space-y-4">
        {/* Nearby Stops Section */}
        {nearbyStops && (
          <div>
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-bold text-sky-600 dark:text-sky-400 flex items-center gap-1.5">
                <Compass className="w-3.5 h-3.5" />
                附近 900 米內車站 ({nearbyStops.length})
              </span>
              <button
                type="button"
                onClick={onClearNearby}
                className="text-[11px] font-semibold text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                關閉
              </button>
            </div>
            {nearbyStops.length === 0 ? (
              <p className="text-xs text-slate-500 p-4 text-center bg-slate-50 dark:bg-slate-900 rounded-xl">
                您目前定位不在香港範圍或 900 米內無車站，請直接輸入站名或路線編號查詢。
              </p>
            ) : (
              <div className="space-y-1.5">
                {[...nearbyStops]
                  .sort((a, b) => {
                    const da = userPosition
                      ? haversineMeters(userPosition.lat, userPosition.lng, a.lat, a.lng)
                      : a.distanceMeters ?? 0;
                    const db = userPosition
                      ? haversineMeters(userPosition.lat, userPosition.lng, b.lat, b.lng)
                      : b.distanceMeters ?? 0;
                    return da - db;
                  })
                  .map((stop) => {
                  const dist = userPosition
                    ? haversineMeters(userPosition.lat, userPosition.lng, stop.lat, stop.lng)
                    : stop.distanceMeters;
                  const walkMin = dist !== undefined ? estimateWalkMinutes(dist) : null;
                  const brg = userPosition
                    ? bearingDeg(userPosition.lat, userPosition.lng, stop.lat, stop.lng)
                    : null;
                  const relDeg =
                    brg !== null && userPosition?.headingDeg !== null && userPosition?.headingDeg !== undefined
                      ? relativeAngleDeg(brg, userPosition.headingDeg)
                      : brg;

                  return (
                    <div
                      key={stop.id}
                      className="w-full flex items-center justify-between gap-2 p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 hover:border-sky-400 transition"
                    >
                      <button
                        type="button"
                        onClick={() => onSelectStop(stop)}
                        className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer"
                      >
                        <span
                          className="w-8 h-8 rounded-lg flex items-center justify-center text-white shrink-0"
                          style={{ backgroundColor: MODE_META[stop.mode].hex }}
                        >
                          <ModeIcon mode={stop.mode} className="w-4 h-4" />
                        </span>
                        <div className="min-w-0">
                          <div className="text-sm font-bold text-slate-900 dark:text-white truncate">
                            {pickLang(lang, stop.nameTc, stop.nameSc, stop.nameEn)}
                          </div>
                          <div className="text-[11px] text-slate-400 truncate">
                            {getModeLabel(stop.mode, lang)}
                            {stop.lines?.length ? ` · ${stop.lines.slice(0, 4).join(', ')}` : ''}
                          </div>
                        </div>
                      </button>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {dist !== undefined && (
                          <div className="text-right">
                            <div className="text-xs font-extrabold text-sky-600 dark:text-sky-400 tabular-nums flex items-center justify-end gap-1">
                              {relDeg !== null && (
                                <Navigation
                                  className="w-3 h-3 text-sky-500 transition-transform duration-200"
                                  style={{ transform: `rotate(${relDeg}deg)` }}
                                />
                              )}
                              <span>{dist}m</span>
                            </div>
                            <div className="text-[10px] text-slate-400 tabular-nums">
                              {brg !== null ? `${cardinalLabel(brg, lang)} · ` : ''}步行{walkMin}分
                            </div>
                          </div>
                        )}

                        <button
                          type="button"
                          onClick={() => onStartWalkToStop(stop)}
                          className="p-2 rounded-lg bg-sky-50 dark:bg-sky-950/70 text-sky-600 dark:text-sky-400 hover:bg-sky-500 hover:text-white transition cursor-pointer"
                          title="步行導航至此站"
                        >
                          <Footprints className="w-3.5 h-3.5" />
                        </button>

                        <button
                          type="button"
                          onClick={() => onStartArToStop(stop)}
                          className="px-2 py-1.5 rounded-lg bg-emerald-500/15 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border border-emerald-500/35 hover:bg-emerald-500 hover:text-slate-950 text-[10.5px] font-black inline-flex items-center gap-1 transition cursor-pointer"
                          title="開啟 AR 實景導航至此站"
                        >
                          <Camera className="w-3.5 h-3.5" />
                          <span>AR</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Quick 1-Tap Popular Route Chips when search is empty (filtered by active mode!) */}
        {!query.trim() && !nearbyStops && (
          <div>
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500 mb-2">
              {modeFilter === 'MTR' ? '全部 10 條港鐵路線' : t.quickPick}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {QUICK_CHIPS.filter((c) => modeFilter === 'ALL' || c.routeId.startsWith(`${modeFilter}:`)).map((c) => (
                <button
                  key={c.routeId}
                  type="button"
                  onClick={() => onSelectRouteById(c.routeId)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-slate-400 dark:hover:border-slate-600 text-xs font-bold text-slate-800 dark:text-slate-100 shadow-xs transition cursor-pointer"
                >
                  <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: c.color }} />
                  <span>{c.label}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        {isSearching && (
          <div className="flex items-center justify-center gap-2 py-6 text-slate-400 text-xs">
            <Loader2 className="w-4 h-4 animate-spin text-sky-500" />
            <span>搜尋香港交通路線與車站...</span>
          </div>
        )}

        {/* Matching Routes */}
        {!nearbyStops && searchResult && searchResult.routes.length > 0 && (
          <div>
            <div className="flex items-center justify-between mb-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                {t.routes} ({searchResult.totalRoutes})
              </span>
            </div>
            <div className="space-y-1.5">
              {searchResult.routes.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => onSelectRoute(r)}
                  className="w-full flex items-center gap-3 p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 hover:border-sky-400 dark:hover:border-sky-500 hover:shadow-sm transition text-left cursor-pointer group"
                >
                  <div
                    className="min-w-[54px] px-2 py-1.5 rounded-lg text-center font-black text-sm tabular-nums shrink-0 shadow-xs"
                    style={{
                      backgroundColor: r.color,
                      color: r.mode === 'CTB' || r.mode === 'LRT' ? '#0f172a' : '#ffffff',
                    }}
                  >
                    {r.route.length > 7 ? r.operator : r.route}
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400">
                        {r.operator}
                      </span>
                      {r.fare && (
                        <span className="text-[10px] font-semibold text-emerald-600 dark:text-emerald-400 tabular-nums">
                          {r.fare}
                        </span>
                      )}
                      {r.description && (
                        <span className="text-[10px] text-slate-400 truncate">{r.description}</span>
                      )}
                    </div>
                    <div className="text-sm font-bold text-slate-900 dark:text-white truncate mt-0.5">
                      {pickLang(lang, r.destTc, r.destSc, r.destEn)}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      由 {pickLang(lang, r.origTc, r.origSc, r.origEn)} 開出
                    </div>
                  </div>

                  <ChevronRight className="w-4 h-4 text-slate-300 group-hover:text-sky-500 shrink-0 transition" />
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Pokeguide-Style Hong Kong Landmarks, Buildings & Street Destinations (Official HKSAR ALS) */}
        {!nearbyStops && query.trim().length >= 2 && placeResults.length > 0 && (
          <div>
            <div className="flex items-center justify-between mb-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5">
                <Camera className="w-3.5 h-3.5" />
                <span>
                  {lang === 'en'
                    ? `HK Buildings & AR Destinations (${placeResults.length})`
                    : `香港大廈 / 地標 AR 實景目的地 (${placeResults.length})`}
                </span>
              </span>
            </div>
            <div className="space-y-1.5">
              {placeResults.map((pl) => (
                <div
                  key={pl.id}
                  className="w-full flex items-center justify-between gap-2 p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-emerald-500/30 dark:border-emerald-500/25 hover:border-emerald-400 transition"
                >
                  <button
                    type="button"
                    onClick={() => onSelectPlaceDestination(pl, false)}
                    className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer"
                  >
                    <span className="w-8 h-8 rounded-lg bg-emerald-600 text-white flex items-center justify-center shrink-0">
                      <Building2 className="w-4 h-4" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-bold text-slate-900 dark:text-white truncate">
                        {lang === 'en' ? pl.nameEn : pl.nameTc}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        {lang === 'en' ? pl.addressEn : pl.addressTc}
                      </div>
                      {pl.nearestMtrNameTc && (
                        <div className="text-[10.5px] font-bold text-sky-600 dark:text-sky-400 mt-0.5 truncate">
                          🚇{' '}
                          {lang === 'en'
                            ? `Near ${pl.nearestMtrNameEn} MTR${pl.nearestExitRef ? ` Exit ${pl.nearestExitRef}` : ''}${pl.nearestExitLandmarkEn ? ` (${pl.nearestExitLandmarkEn})` : ''} · ${pl.nearestMtrDistMeters}m`
                            : `最近港鐵：${pl.nearestMtrNameTc}站${pl.nearestExitRef ? ` ${pl.nearestExitRef} 出口` : ''}${pl.nearestExitLandmarkTc ? `（${pl.nearestExitLandmarkTc}）` : ''} · 約 ${pl.nearestMtrDistMeters}m`}
                        </div>
                      )}
                    </div>
                  </button>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => onSelectPlaceDestination(pl, false)}
                      className="p-2 rounded-lg bg-sky-50 dark:bg-sky-950/70 text-sky-600 dark:text-sky-400 hover:bg-sky-500 hover:text-white transition cursor-pointer"
                      title="在地圖顯示步行路線"
                    >
                      <Footprints className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onSelectPlaceDestination(pl, true)}
                      className="px-2.5 py-1.5 rounded-lg bg-gradient-to-r from-emerald-400 to-teal-400 hover:from-emerald-300 hover:to-teal-300 text-slate-950 text-[11px] font-black inline-flex items-center gap-1 shadow-xs transition cursor-pointer"
                      title="開啟 AR 實景鏡頭導航至此目的地"
                    >
                      <Camera className="w-3.5 h-3.5" />
                      <span>AR 實景</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Matching Stops */}
        {!nearbyStops && searchResult && searchResult.stops.length > 0 && (
          <div>
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500 mb-2">
              {t.stops} ({searchResult.totalStops})
            </div>
            <div className="space-y-1.5">
              {searchResult.stops.map((s) => (
                <div
                  key={s.id}
                  className="w-full flex items-center gap-2 p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 hover:border-sky-400 transition group"
                >
                  <button
                    type="button"
                    onClick={() => onSelectStop(s)}
                    className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer"
                  >
                    <span
                      className="w-8 h-8 rounded-lg flex items-center justify-center text-white shrink-0"
                      style={{ backgroundColor: MODE_META[s.mode].hex }}
                    >
                      <MapPin className="w-4 h-4" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-bold text-slate-900 dark:text-white truncate">
                        {pickLang(lang, s.nameTc, s.nameSc, s.nameEn)}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        {getModeLabel(s.mode, lang)} · {s.nameEn}
                      </div>
                      {s.lines && s.lines.length > 0 && (
                        <div className="flex items-center gap-1 flex-wrap mt-1">
                          {s.lines.slice(0, 6).map((ln) => (
                            <span
                              key={ln}
                              className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10px] font-bold text-slate-600 dark:text-slate-300"
                            >
                              {ln}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => onStartArToStop(s)}
                    className="px-2 py-1.5 rounded-lg bg-emerald-500/15 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border border-emerald-500/35 hover:bg-emerald-500 hover:text-slate-950 text-[10.5px] font-black inline-flex items-center gap-1 shrink-0 transition cursor-pointer"
                    title="開啟 AR 實景導航至此車站"
                  >
                    <Camera className="w-3.5 h-3.5" />
                    <span>AR</span>
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Empty State */}
        {!nearbyStops &&
          !isSearching &&
          searchResult &&
          searchResult.routes.length === 0 &&
          searchResult.stops.length === 0 &&
          placeResults.length === 0 && (
            <div className="p-6 text-center rounded-2xl bg-slate-50 dark:bg-slate-900 border border-dashed border-slate-300 dark:border-slate-700">
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">{t.noResults}</p>
            </div>
          )}
      </div>
    </div>
  );
}
