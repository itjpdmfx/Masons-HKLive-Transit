import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Bell,
  Box,
  Camera,
  ChevronDown,
  ChevronUp,
  Download,
  Gauge,
  Globe,
  Home,
  Loader2,
  LocateFixed,
  Map as MapIcon,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Sun,
  TrainFront,
} from 'lucide-react';
import type {
  ArrivalAlertRule,
  DatasetHealthItem,
  FirebaseClientConfig,
  HkPlaceDestination,
  Language,
  MtrExitItem,
  RouteDetailResponse,
  RouteLiveDynamicsResponse,
  SearchResponse,
  SpeedCamera,
  StopEtaResponse,
  TrafficDetectorPoint,
  TrafficSummaryResponse,
  TransportMode,
  UnifiedRoute,
  UnifiedStop,
  WalkRouteResponse,
} from '../shared/types';
import { api, getCachedMtrNetwork, type MtrNetworkOverlay } from './services/api';
import { useLiveLocation } from './hooks/useLiveLocation';
import { haversineMeters } from './utils/geo';
import { isNativeApp, resolveApiUrl, syncNativeStatusBar, triggerNativeHaptic } from './utils/platform';
import {
  getSavedFcmToken,
  initFcmAndGetToken,
  loadFirebaseConfig,
  registerPwaServiceWorker,
  saveFirebaseConfig,
  showPwaNotification,
} from './services/fcmClient';
import { UI_TEXT, pickLang } from './i18n';
import { SearchAndRoutePanel } from './components/SearchAndRoutePanel';
import { LiveWalkGuideCard } from './components/LiveWalkGuideCard';
import { TouchHomeHub, UiModeToggle, type UiLayoutMode } from './components/TouchHomeHub';

// Start fetching the 3D map module in parallel with React boot (eliminates React.lazy serial waterfall!)
// while keeping 2D Leaflet, AR Navigator, and secondary Drawers lazy-loaded only on demand.
const map3DImport = import('./components/TransitMap3D');
const TransitMap3D = lazy(() => map3DImport.then((m) => ({ default: m.TransitMap3D })));
const TransitMap = lazy(() =>
  import('./components/TransitMap').then((m) => ({ default: m.TransitMap })),
);
const ARWalkNavigator = lazy(() =>
  import('./components/ARWalkNavigator').then((m) => ({ default: m.ARWalkNavigator })),
);
const NotificationsDrawer = lazy(() =>
  import('./components/NotificationsDrawer').then((m) => ({ default: m.NotificationsDrawer })),
);
const TrafficInsightsDrawer = lazy(() =>
  import('./components/TrafficInsightsDrawer').then((m) => ({ default: m.TrafficInsightsDrawer })),
);

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

type SheetSnap = 'peek' | 'half' | 'full';

export default function App() {
  const [lang, setLang] = useState<Language>('zh-HK');
  const [darkMode, setDarkMode] = useState(true);
  const [is3DMode, setIs3DMode] = useState(true);
  const [viewportWidth, setViewportWidth] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth : 1280,
  );
  // 3-tier responsive layout: Mobile (<768px) uses bottom sheet; iPad (768-1279px) & Desktop (>=1280px) use floating side panel
  const isDesktop = viewportWidth >= 768;
  const isTablet = viewportWidth >= 768 && viewportWidth < 1280;
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [sheetSnap, setSheetSnap] = useState<SheetSnap>('half');

  const nativeApp = isNativeApp();

  // Dual UI Mode: Native Android APK locks into dedicated Mobile Touch UI; Web lets users toggle Classic <-> Mobile/iPad Touch UI
  const [uiMode, setUiMode] = useState<UiLayoutMode>(() => {
    if (typeof window === 'undefined') return 'classic';
    if (isNativeApp()) return 'touch';
    try {
      const saved = window.localStorage.getItem('hk_transit_ui_mode');
      if (saved === 'classic' || saved === 'touch') return saved;
    } catch {
      // ignore storage restrictions
    }
    const isTouchCapable =
      window.innerWidth < 1280 ||
      (typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches);
    return isTouchCapable ? 'touch' : 'classic';
  });
  const [touchBrowseActive, setTouchBrowseActive] = useState(false);

  const sidebarWidthPx =
    uiMode === 'touch'
      ? viewportWidth >= 1280
        ? 412
        : viewportWidth >= 1024
          ? 386
          : 352
      : viewportWidth >= 1280
        ? 410
        : viewportWidth >= 1024
          ? 372
          : 336;
  const sidebarOffsetLeft = !isDesktop ? 0 : sidebarCollapsed ? 24 : sidebarWidthPx + 32;

  // Search & Transit selection state
  const [query, setQuery] = useState('');
  const [modeFilter, setModeFilter] = useState<TransportMode | 'ALL'>('ALL');
  const [searchResult, setSearchResult] = useState<SearchResponse | null>(null);
  const [placeResults, setPlaceResults] = useState<HkPlaceDestination[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [nearbyStops, setNearbyStops] = useState<UnifiedStop[] | null>(null);
  const [walkTarget, setWalkTarget] = useState<UnifiedStop | null>(null);
  const [walkRoute, setWalkRoute] = useState<WalkRouteResponse | null>(null);
  const [arOpen, setArOpen] = useState(false);
  const [activePlaceHint, setActivePlaceHint] = useState<{
    nearestMtrNameTc?: string;
    nearestMtrNameEn?: string;
    nearestMtrDistMeters?: number;
    nearestExitRef?: string;
    nearestExitLandmarkTc?: string;
    nearestExitLandmarkEn?: string;
    nearestExitAccessible?: boolean;
    addressTc?: string;
    addressEn?: string;
  } | null>(null);
  const [pickLocationMode, setPickLocationMode] = useState(false);

  const {
    position: userPosition,
    isTracking,
    isLocating,
    followMe,
    setFollowMe,
    compassState,
    errorMsg: locationErrorMsg,
    startTracking,
    stopTracking,
    requestCompassPermission,
    useIpFallback,
    setManualPosition,
  } = useLiveLocation();

  const [routeDetail, setRouteDetail] = useState<RouteDetailResponse | null>(null);
  const [routeDynamics, setRouteDynamics] = useState<RouteLiveDynamicsResponse | null>(null);
  const [isLoadingDynamics, setIsLoadingDynamics] = useState(false);
  const [showDynamicRouteTraffic, setShowDynamicRouteTraffic] = useState(true);
  const [isLoadingRoute, setIsLoadingRoute] = useState(false);
  const [selectedStop, setSelectedStop] = useState<UnifiedStop | null>(null);
  const [destinationStop, setDestinationStop] = useState<UnifiedStop | null>(null);
  const [stopEta, setStopEta] = useState<StopEtaResponse | null>(null);
  const [isLoadingEta, setIsLoadingEta] = useState(false);
  const [etaUpdatedAt, setEtaUpdatedAt] = useState(() => Date.now());
  const [focusPoint, setFocusPoint] = useState<{
    lat: number;
    lng: number;
    zoom?: number;
    ts: number;
  } | null>(null);

  // Map Overlays & Road Data (hydrate MTR network + 614 exits in 0ms from localStorage SWR cache!)
  const [mtrNetwork, setMtrNetwork] = useState<MtrNetworkOverlay | null>(() => getCachedMtrNetwork());
  const [showMtrNetwork, setShowMtrNetwork] = useState(true);
  const [traffic, setTraffic] = useState<TrafficSummaryResponse | null>(null);
  const [showTrafficLayer, setShowTrafficLayer] = useState(false);
  const [isLoadingTraffic, setIsLoadingTraffic] = useState(false);
  const [speedCameras, setSpeedCameras] = useState<SpeedCamera[]>([]);
  const [showCameraLayer, setShowCameraLayer] = useState(false);
  const [datasets, setDatasets] = useState<DatasetHealthItem[]>([]);

  // Drawers & Toast
  const [notifOpen, setNotifOpen] = useState(false);
  const [trafficOpen, setTrafficOpen] = useState(false);
  const [toast, setToast] = useState<{ title: string; body?: string } | null>(null);

  // FCM & PWA Notifications
  const [permission, setPermission] = useState<NotificationPermission | 'unsupported'>(() =>
    typeof window !== 'undefined' && 'Notification' in window ? Notification.permission : 'unsupported',
  );
  const [firebaseConfig, setFirebaseConfig] = useState<FirebaseClientConfig>(() => loadFirebaseConfig());
  const [fcmToken, setFcmToken] = useState<string | null>(() => getSavedFcmToken());
  const [fcmStatusMsg, setFcmStatusMsg] = useState('');
  const [serverFcmConfigured, setServerFcmConfigured] = useState(false);
  const [alerts, setAlerts] = useState<ArrivalAlertRule[]>([]);
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);

  const toastTimerRef = useRef<number | null>(null);
  const showToast = useCallback((title: string, body?: string) => {
    setToast({ title, body });
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 4500);
  }, []);

  // Track dark mode class on <html> and sync native Android 14+ edge-to-edge Status Bar style
  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
    void syncNativeStatusBar(darkMode);
  }, [darkMode]);

  // Responsive viewport detection (Mobile < 768px, iPad 768-1279px, Desktop >= 1280px)
  useEffect(() => {
    const onResize = () => {
      const w = window.innerWidth;
      setViewportWidth(w);
      if (w >= 1280) setSidebarCollapsed(false);
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Register PWA Service Worker, Install Prompt, and initial datasets
  useEffect(() => {
    void registerPwaServiceWorker();

    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };
    window.addEventListener('beforeinstallprompt', onBeforeInstall);

    // Priority 1 (0ms): Revalidate MTR network + 614 exits in background (already hydrated synchronously from localStorage!)
    void api.getMtrNetwork().then(setMtrNetwork).catch(() => undefined);

    // Priority 2 (deferred 1200ms): Only load lightweight alert rules; defer heavy /api/health catalog check until drawer opens!
    const bgTimer = window.setTimeout(() => {
      void api
        .getAlerts()
        .then((res) => setAlerts(res.rules))
        .catch(() => undefined);
    }, 1200);

    return () => {
      window.clearTimeout(bgTimer);
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
    };
  }, []);

  // Load dataset health & FCM server config on-demand when Notifications or Traffic drawer opens
  useEffect(() => {
    if ((!notifOpen && !trafficOpen) || datasets.length > 0) return;
    void api
      .getHealth()
      .then((h) => {
        setDatasets(h.datasets);
        setServerFcmConfigured(h.notifications.fcmServerConfigured);
      })
      .catch(() => undefined);
  }, [notifOpen, trafficOpen, datasets.length]);

  const isIdleTouchHome =
    uiMode === 'touch' &&
    !touchBrowseActive &&
    !routeDetail &&
    !isLoadingRoute &&
    !selectedStop &&
    !nearbyStops &&
    !query.trim() &&
    modeFilter === 'ALL';

  // Debounced unified search with AbortController (skips unnecessary cold-start /api/search when idle on Touch Home Hub!)
  useEffect(() => {
    if (isIdleTouchHome) return;

    const controller = new AbortController();
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setPlaceResults([]);
    }

    const timer = window.setTimeout(async () => {
      setIsSearching(true);
      try {
        const [res, placesRes] = await Promise.all([
          api.search(query, modeFilter, 30, controller.signal),
          trimmed.length >= 2
            ? api
                .searchPlaces(trimmed, controller.signal)
                .catch(() => ({ places: [] as HkPlaceDestination[] }))
            : Promise.resolve({ places: [] as HkPlaceDestination[] }),
        ]);
        if (!controller.signal.aborted) {
          setSearchResult(res);
          setPlaceResults(placesRes.places);
        }
      } catch {
        // ignore aborted or transient search errors
      } finally {
        if (!controller.signal.aborted) setIsSearching(false);
      }
    }, query ? 180 : 0);

    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [query, modeFilter, isIdleTouchHome]);

  // Load live traffic on demand when layer or drawer opens
  const loadTraffic = useCallback(async () => {
    setIsLoadingTraffic(true);
    try {
      const data = await api.getLiveTraffic();
      setTraffic(data);
      const h = await api.getHealth();
      setDatasets(h.datasets);
    } catch {
      showToast('實時路況讀取失敗', '請稍後再試');
    } finally {
      setIsLoadingTraffic(false);
    }
  }, [showToast]);

  const loadCameras = useCallback(async () => {
    try {
      const res = await api.getSpeedCameras();
      setSpeedCameras(res.cameras);
      const h = await api.getHealth();
      setDatasets(h.datasets);
    } catch {
      showToast('偵速攝影機資料讀取失敗');
    }
  }, [showToast]);

  const handleToggleTrafficLayer = useCallback(() => {
    setShowTrafficLayer((prev) => {
      const next = !prev;
      if (next && !traffic) void loadTraffic();
      return next;
    });
  }, [traffic, loadTraffic]);

  const handleToggleCameraLayer = useCallback(() => {
    setShowCameraLayer((prev) => {
      const next = !prev;
      if (next && speedCameras.length === 0) void loadCameras();
      return next;
    });
  }, [speedCameras.length, loadCameras]);

  // Fetch ETA for current selectedStop (optionally scoped to active routeDetail)
  const fetchCurrentEta = useCallback(
    async (stop: UnifiedStop, activeRoute: RouteDetailResponse | null) => {
      setIsLoadingEta(true);
      try {
        const res = await api.getEta({
          mode: stop.mode,
          stopId: stop.stopId,
          route: activeRoute?.route.route,
          bound: activeRoute?.route.bound,
          serviceType: activeRoute?.route.serviceType,
          routeId: activeRoute?.route.routeId,
          stopSeq: stop.seq,
          lineCode: activeRoute?.route.mode === 'MTR' ? activeRoute.route.route : stop.lineCode,
        });
        setStopEta(res);
        setEtaUpdatedAt(Date.now());
      } catch (err) {
        console.warn('ETA fetch failed:', err);
      } finally {
        setIsLoadingEta(false);
      }
    },
    [],
  );

  // Fetch live corridor dynamics (live segment traffic speeds + all moving trains/buses/minibuses)
  const fetchRouteDynamics = useCallback(async (routeId: string) => {
    setIsLoadingDynamics(true);
    try {
      const dyn = await api.getRouteLiveDynamics(routeId);
      setRouteDynamics((prev) => (prev && prev.routeId !== routeId ? dyn : dyn));
    } catch (err) {
      console.warn('Route dynamics fetch failed:', err);
    } finally {
      setIsLoadingDynamics(false);
    }
  }, []);

  // Visibility-aware 20-second ETA + Live Route Dynamics refresh (eliminates 1Hz full-App re-renders!)
  useEffect(() => {
    if (!selectedStop && !routeDetail) return;
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'hidden') return;
      if (selectedStop) void fetchCurrentEta(selectedStop, routeDetail);
      if (routeDetail) void fetchRouteDynamics(routeDetail.route.id);
      setEtaUpdatedAt(Date.now());
    }, 20000);
    return () => window.clearInterval(interval);
  }, [selectedStop, routeDetail, fetchCurrentEta, fetchRouteDynamics]);

  const handleUserMapDrag = useCallback(() => setFollowMe(false), [setFollowMe]);

  // Select a route by ID (fire route-detail AND route-live IN PARALLEL so dynamic corridor traffic loads immediately!)
  const handleSelectRouteById = useCallback(
    async (routeId: string, preferredStopId?: string) => {
      setIsLoadingRoute(true);
      setStopEta(null);
      setRouteDynamics(null);
      setDestinationStop(null);
      if (!isDesktop) setSheetSnap('half');

      // Kick off live dynamic corridor traffic immediately in parallel with route detail
      void fetchRouteDynamics(routeId);

      try {
        const detail = await api.getRouteDetail(routeId);
        setRouteDetail(detail);
        const targetStop =
          (preferredStopId
            ? detail.stops.find((s) => s.stopId === preferredStopId)
            : detail.stops[0]) ?? detail.stops[0] ?? null;
        setSelectedStop(targetStop);
        // If route-detail normalized a GMB short ID (e.g. GMB:KLN:16 -> GMB:KLN:16:2004629:1), refresh dynamics with canonical ID
        if (detail.route.id !== routeId) {
          void fetchRouteDynamics(detail.route.id);
        }
        if (targetStop) {
          void fetchCurrentEta(targetStop, detail);
        }
      } catch (err) {
        showToast('無法載入路線資料', (err as Error).message);
      } finally {
        setIsLoadingRoute(false);
      }
    },
    [fetchCurrentEta, fetchRouteDynamics, isDesktop, showToast],
  );

  const handleSelectRoute = useCallback(
    (route: UnifiedRoute) => {
      void handleSelectRouteById(route.id);
    },
    [handleSelectRouteById],
  );

  const handleSelectStop = useCallback(
    (stop: UnifiedStop) => {
      setSelectedStop(stop);
      setFocusPoint({ lat: stop.lat, lng: stop.lng, zoom: 16, ts: Date.now() });
      if (!isDesktop && sheetSnap === 'peek') setSheetSnap('half');

      // If clicking a stop that belongs to current active route, keep routeDetail
      const sameRoute =
        routeDetail &&
        routeDetail.stops.some((s) => s.stopId === stop.stopId && s.mode === stop.mode);
      if (sameRoute) {
        void fetchCurrentEta(stop, routeDetail);
      } else {
        setRouteDetail(null);
        void fetchCurrentEta(stop, null);
      }
    },
    [routeDetail, fetchCurrentEta, isDesktop, sheetSnap],
  );

  const handleSelectMtrStationFromMap = useCallback(
    (stationCode: string, lineCode: string) => {
      void handleSelectRouteById(`MTR:${lineCode}`, stationCode);
    },
    [handleSelectRouteById],
  );

  const handleClearSelection = useCallback(() => {
    setRouteDetail(null);
    setRouteDynamics(null);
    setSelectedStop(null);
    setDestinationStop(null);
    setStopEta(null);
  }, []);

  const lastWalkOriginRef = useRef<{ lat: number; lng: number; targetId: string } | null>(null);

  // Fetch / refresh walking route whenever user moves > 20m or walkTarget changes
  useEffect(() => {
    if (!walkTarget || !userPosition) {
      setWalkRoute(null);
      lastWalkOriginRef.current = null;
      return;
    }
    const prev = lastWalkOriginRef.current;
    if (
      prev &&
      prev.targetId === walkTarget.id &&
      haversineMeters(prev.lat, prev.lng, userPosition.lat, userPosition.lng) < 20
    ) {
      return;
    }
    lastWalkOriginRef.current = {
      lat: userPosition.lat,
      lng: userPosition.lng,
      targetId: walkTarget.id,
    };

    let cancelled = false;
    void api
      .getWalkRoute(userPosition.lat, userPosition.lng, walkTarget.lat, walkTarget.lng)
      .then((res) => {
        if (!cancelled) setWalkRoute(res);
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
    };
  }, [walkTarget, userPosition]);

  const loadNearbyForCoords = useCallback(
    async (lat: number, lng: number, openPanel = true) => {
      try {
        const res = await api.findNearby(lat, lng, 950);
        setNearbyStops(res.stops);
        if (openPanel) {
          setRouteDetail(null);
          setRouteDynamics(null);
          setSelectedStop(null);
          if (!isDesktop) setSheetSnap('half');
        }
      } catch {
        showToast('搜尋附近車站失敗');
      }
    },
    [isDesktop, showToast],
  );

  const handleFindNearby = useCallback(() => {
    if (userPosition && isTracking) {
      setFocusPoint({ lat: userPosition.lat, lng: userPosition.lng, zoom: 16, ts: Date.now() });
      setFollowMe(true);
      void loadNearbyForCoords(userPosition.lat, userPosition.lng, true);
      return;
    }
    void startTracking((pos) => {
      setFocusPoint({ lat: pos.lat, lng: pos.lng, zoom: 16, ts: Date.now() });
      void loadNearbyForCoords(pos.lat, pos.lng, true);
    });
  }, [userPosition, isTracking, setFollowMe, loadNearbyForCoords, startTracking]);

  const handleStartWalkToStop = useCallback(
    (stop: UnifiedStop) => {
      setActivePlaceHint(null);
      setWalkTarget(stop);
      setSelectedStop(stop);
      if (!isDesktop) setSheetSnap('peek');
      if (userPosition) {
        setFocusPoint({
          lat: (userPosition.lat + stop.lat) / 2,
          lng: (userPosition.lng + stop.lng) / 2,
          zoom: 16,
          ts: Date.now(),
        });
        setFollowMe(false);
        showToast(
          `開始步行導航至 ${pickLang(lang, stop.nameTc, stop.nameSc, stop.nameEn)}`,
          '已規劃實時步行路線與方向指示',
        );
      } else {
        void startTracking((pos) => {
          setFocusPoint({
            lat: (pos.lat + stop.lat) / 2,
            lng: (pos.lng + stop.lng) / 2,
            zoom: 16,
            ts: Date.now(),
          });
          setFollowMe(false);
        });
        showToast('正在啟動實時 GPS / 指南針定位...', '取得位置後將顯示步行導航路線');
      }
    },
    [userPosition, lang, isDesktop, setFollowMe, startTracking, showToast],
  );

  const handleStartArToStop = useCallback(
    (stop: UnifiedStop) => {
      handleStartWalkToStop(stop);
      setArOpen(true);
    },
    [handleStartWalkToStop],
  );

  const handleSelectPlaceDestination = useCallback(
    (place: HkPlaceDestination, openAr: boolean) => {
      const syntheticTarget: UnifiedStop = {
        id: place.id,
        stopId: place.id,
        mode: 'MTR',
        nameTc: place.nameTc,
        nameSc: place.nameTc,
        nameEn: place.nameEn,
        lat: place.lat,
        lng: place.lng,
      };
      setActivePlaceHint({
        nearestMtrNameTc: place.nearestMtrNameTc,
        nearestMtrNameEn: place.nearestMtrNameEn,
        nearestMtrDistMeters: place.nearestMtrDistMeters,
        nearestExitRef: place.nearestExitRef,
        nearestExitLandmarkTc: place.nearestExitLandmarkTc,
        nearestExitLandmarkEn: place.nearestExitLandmarkEn,
        addressTc: place.addressTc,
        addressEn: place.addressEn,
      });
      setWalkTarget(syntheticTarget);
      if (!isDesktop) setSheetSnap('peek');
      if (userPosition) {
        setFocusPoint({
          lat: (userPosition.lat + place.lat) / 2,
          lng: (userPosition.lng + place.lng) / 2,
          zoom: 16,
          ts: Date.now(),
        });
        setFollowMe(false);
      } else {
        void startTracking((pos) => {
          setFocusPoint({
            lat: (pos.lat + place.lat) / 2,
            lng: (pos.lng + place.lng) / 2,
            zoom: 16,
            ts: Date.now(),
          });
          setFollowMe(false);
        });
      }
      if (openAr) {
        setArOpen(true);
      } else {
        showToast(
          `已規劃步行前往 ${lang === 'en' ? place.nameEn : place.nameTc}`,
          '可隨時點擊「AR 實景導航」開啟鏡頭指引',
        );
      }
    },
    [isDesktop, userPosition, lang, setFollowMe, startTracking, showToast],
  );

  const handleFocusMtrExit = useCallback(
    (exit: MtrExitItem) => {
      setFollowMe(false);
      setFocusPoint({ lat: exit.lat, lng: exit.lng, zoom: 16.7, ts: Date.now() });
      if (!isDesktop) setSheetSnap('peek');
    },
    [isDesktop, setFollowMe],
  );

  const handleNavigateToMtrExit = useCallback(
    (exit: MtrExitItem, openAr: boolean) => {
      const st = mtrNetwork?.stations.find((s) => s.code === exit.stationCode);
      const stTc = st?.nameTc || exit.stationCode;
      const stSc = st?.nameSc || stTc;
      const stEn = st?.nameEn || exit.stationCode;
      const syntheticExitTarget: UnifiedStop = {
        id: `MTR_EXIT:${exit.id}`,
        stopId: exit.stationCode,
        mode: 'MTR',
        nameTc: `${stTc}站 ${exit.ref} 出口${exit.landmarkTc ? ` (${exit.landmarkTc})` : ''}`,
        nameSc: `${stSc}站 ${exit.ref} 出口${exit.landmarkSc ? ` (${exit.landmarkSc})` : ''}`,
        nameEn: `${stEn} Exit ${exit.ref}${exit.landmarkEn ? ` (${exit.landmarkEn})` : ''}`,
        lat: exit.lat,
        lng: exit.lng,
      };
      setActivePlaceHint({
        nearestMtrNameTc: stTc,
        nearestMtrNameEn: stEn,
        nearestExitRef: exit.ref,
        nearestExitLandmarkTc: exit.landmarkTc || undefined,
        nearestExitLandmarkEn: exit.landmarkEn || undefined,
        nearestExitAccessible: exit.accessible,
      });
      setWalkTarget(syntheticExitTarget);
      if (!isDesktop) setSheetSnap('peek');

      if (userPosition) {
        setFocusPoint({
          lat: (userPosition.lat + exit.lat) / 2,
          lng: (userPosition.lng + exit.lng) / 2,
          zoom: 16.4,
          ts: Date.now(),
        });
        setFollowMe(false);
      } else {
        setFocusPoint({ lat: exit.lat, lng: exit.lng, zoom: 16.6, ts: Date.now() });
        void startTracking((pos) => {
          setFocusPoint({
            lat: (pos.lat + exit.lat) / 2,
            lng: (pos.lng + exit.lng) / 2,
            zoom: 16.4,
            ts: Date.now(),
          });
          setFollowMe(false);
        });
      }

      if (openAr) {
        setArOpen(true);
      } else {
        const exitLabel =
          lang === 'en' ? syntheticExitTarget.nameEn : syntheticExitTarget.nameTc;
        showToast(
          `開始步行導航至 ${exitLabel}`,
          '已規劃行人路黃色虛線與過路處指示',
        );
      }
    },
    [mtrNetwork, isDesktop, userPosition, lang, setFollowMe, startTracking, showToast],
  );

  const handlePickManualLocation = useCallback(
    (lat: number, lng: number) => {
      const pos = setManualPosition(lat, lng);
      setPickLocationMode(false);
      setFocusPoint({ lat: pos.lat, lng: pos.lng, zoom: 16, ts: Date.now() });
      // Always refresh nearby stops if nearby list is currently visible or no walkTarget is active
      if (!walkTarget || nearbyStops !== null) {
        void loadNearbyForCoords(pos.lat, pos.lng, !walkTarget);
      }
      showToast('已更新您的位置', '已自動計算附近巴士站 / 港鐵站與步行方向');
    },
    [setManualPosition, walkTarget, nearbyStops, loadNearbyForCoords, showToast],
  );

  // FCM + PWA handlers
  const handleEnableNotifications = useCallback(async () => {
    const res = await initFcmAndGetToken(firebaseConfig, (payload) => {
      showToast(payload.title, payload.body);
    });
    if ('Notification' in window) setPermission(Notification.permission);
    if (res.token) setFcmToken(res.token);
    setFcmStatusMsg(res.statusMessage);
    showToast('通知設定更新', res.statusMessage);
  }, [firebaseConfig, showToast]);

  const handleSaveFirebaseConfig = useCallback((cfg: FirebaseClientConfig) => {
    saveFirebaseConfig(cfg);
    setFirebaseConfig(cfg);
  }, []);

  const handleSendTestPush = useCallback(async () => {
    if ('Notification' in window && Notification.permission !== 'granted') {
      await handleEnableNotifications();
    }
    const res = await api.sendTestPush({ token: fcmToken || undefined });
    const shown = await showPwaNotification(res.event.title, res.event.body);
    showToast(
      res.fcmResult.sent ? 'FCM + PWA 推送已發送' : shown ? 'PWA 本地測試通知已觸發' : '測試通知已建立',
      res.fcmResult.sent ? `Message ID: ${res.fcmResult.messageId}` : res.fcmResult.reason,
    );
  }, [fcmToken, handleEnableNotifications, showToast]);

  const handleCreateAlert = useCallback(
    async (thresholdMinutes: number) => {
      if (!selectedStop || !routeDetail) return;
      if ('Notification' in window && Notification.permission === 'default') {
        await handleEnableNotifications();
      }
      const { rule } = await api.createAlert({
        mode: routeDetail.route.mode,
        route: routeDetail.route.route,
        routeId: routeDetail.route.routeId,
        bound: routeDetail.route.bound,
        serviceType: routeDetail.route.serviceType,
        region: routeDetail.route.region,
        lineCode: routeDetail.route.mode === 'MTR' ? routeDetail.route.route : undefined,
        stopId: selectedStop.stopId,
        stopNameTc: selectedStop.nameTc,
        stopNameEn: selectedStop.nameEn,
        destTc: routeDetail.route.destTc,
        destEn: routeDetail.route.destEn,
        thresholdMinutes,
        enabled: true,
        fcmToken: fcmToken || undefined,
      });
      setAlerts((prev) => [rule, ...prev]);
      showToast(
        `已設定 ${rule.route} 到站提醒`,
        `${rule.stopNameTc} · 提前 ${thresholdMinutes} 分鐘推送 (FCM/PWA)`,
      );
    },
    [selectedStop, routeDetail, fcmToken, handleEnableNotifications, showToast],
  );

  const handleToggleAlert = useCallback(async (id: string, enabled: boolean) => {
    const { rule } = await api.toggleAlert(id, enabled);
    setAlerts((prev) => prev.map((r) => (r.id === id ? rule : r)));
  }, []);

  const handleDeleteAlert = useCallback(async (id: string) => {
    await api.deleteAlert(id);
    setAlerts((prev) => prev.filter((r) => r.id !== id));
  }, []);

  const handleInstallPwa = useCallback(async () => {
    if (!deferredPrompt) return;
    await deferredPrompt.prompt();
    const choice = await deferredPrompt.userChoice;
    if (choice.outcome === 'accepted') {
      setDeferredPrompt(null);
      showToast('已開始安裝 HK Live Transit PWA');
    }
  }, [deferredPrompt, showToast]);

  const hasAlertForCurrent = useMemo(() => {
    if (!selectedStop || !routeDetail) return false;
    return alerts.some(
      (a) =>
        a.enabled &&
        a.stopId === selectedStop.stopId &&
        a.route === routeDetail.route.route &&
        a.mode === routeDetail.route.mode,
    );
  }, [alerts, selectedStop, routeDetail]);

  const activeAlertsCount = useMemo(() => alerts.filter((a) => a.enabled).length, [alerts]);

  // Only open persistent SSE stream when user actually has active arrival alerts (saves mobile HTTP slots & battery!)
  useEffect(() => {
    if (activeAlertsCount === 0) return;
    const es = new EventSource(resolveApiUrl('/api/alerts/stream'));
    es.addEventListener('arrival-alert', (ev) => {
      try {
        const data = JSON.parse((ev as MessageEvent).data) as {
          title: string;
          body: string;
          route: string;
          stopName: string;
        };
        showToast(data.title, data.body);
        void showPwaNotification(data.title, data.body, { route: data.route });
      } catch {
        // ignore
      }
    });
    return () => es.close();
  }, [activeAlertsCount, showToast]);

  const cycleLang = () => {
    setLang((prev) => (prev === 'zh-CN' ? 'zh-HK' : prev === 'zh-HK' ? 'en' : 'zh-CN'));
  };

  const handleChangeUiMode = useCallback(
    (nextMode: UiLayoutMode) => {
      setUiMode(nextMode);
      try {
        window.localStorage.setItem('hk_transit_ui_mode', nextMode);
      } catch {
        // ignore storage errors
      }
      if (nextMode === 'touch') {
        showToast(
          lang === 'en' ? 'Switched to Mobile & iPad Touch UI' : '已切換至手機 / iPad 觸控版介面',
          lang === 'en'
            ? 'Tap the top toggle anytime to return to Classic UI'
            : '隨時可點選頂部切換鍵返回原版經典介面',
        );
      } else {
        setTouchBrowseActive(false);
        showToast(
          lang === 'en' ? 'Switched to Original Classic UI' : '已切換回原版經典介面',
          lang === 'en'
            ? 'Tap the top toggle anytime to try Mobile / iPad UI'
            : '隨時可點選頂部切換鍵體驗手機 / iPad 觸控版',
        );
      }
    },
    [lang, showToast],
  );

  const handleReturnTouchHome = useCallback(() => {
    void triggerNativeHaptic('light');
    setTouchBrowseActive(false);
    setQuery('');
    setModeFilter('ALL');
    setNearbyStops(null);
    handleClearSelection();
  }, [handleClearSelection]);

  // Android 14+ Hardware & Predictive Back Gesture handler (navigates step-by-step instead of exiting immediately!)
  const backStateRef = useRef({
    arOpen,
    notifOpen,
    trafficOpen,
    sheetSnap,
    hasActiveContent: false,
  });
  backStateRef.current = {
    arOpen,
    notifOpen,
    trafficOpen,
    sheetSnap,
    hasActiveContent: Boolean(
      routeDetail || selectedStop || nearbyStops || query.trim() || touchBrowseActive || modeFilter !== 'ALL',
    ),
  };

  useEffect(() => {
    if (!nativeApp) return;
    let removeListener: (() => Promise<void>) | null = null;
    let disposed = false;

    void import('@capacitor/app')
      .then(async ({ App: CapApp }) => {
        if (disposed) return;
        const handle = await CapApp.addListener('backButton', () => {
          const st = backStateRef.current;
          void triggerNativeHaptic('light');
          if (st.arOpen) {
            setArOpen(false);
          } else if (st.notifOpen) {
            setNotifOpen(false);
          } else if (st.trafficOpen) {
            setTrafficOpen(false);
          } else if (st.sheetSnap === 'full') {
            setSheetSnap('half');
          } else if (st.hasActiveContent) {
            handleReturnTouchHome();
            setSheetSnap('half');
          } else {
            void CapApp.minimizeApp();
          }
        });
        removeListener = () => handle.remove();
      })
      .catch(() => undefined);

    return () => {
      disposed = true;
      if (removeListener) void removeListener();
    };
  }, [nativeApp, handleReturnTouchHome]);

  const showTouchHomeHub =
    uiMode === 'touch' &&
    !touchBrowseActive &&
    !routeDetail &&
    !isLoadingRoute &&
    !selectedStop &&
    !nearbyStops &&
    !query.trim() &&
    modeFilter === 'ALL';

  const t = UI_TEXT[lang];

  const sheetHeightClass =
    sheetSnap === 'full' ? 'h-[84dvh]' : sheetSnap === 'half' ? 'h-[52dvh]' : 'h-[132px]';

  return (
    <div className="relative h-[100dvh] w-screen overflow-hidden bg-slate-100 dark:bg-slate-950 select-none">
      {/* FULL-BLEED INTERACTIVE HONG KONG TRANSIT MAP (3D Outline WebGL OR 2D LandsD) */}
      <Suspense
        fallback={
          <div
            className="h-full w-full relative overflow-hidden bg-[#080e1a]"
            style={{
              backgroundImage:
                'radial-gradient(circle at 50% 38%, rgba(14,165,233,0.12), transparent 62%), linear-gradient(rgba(56,189,248,0.06) 1px, transparent 1px), linear-gradient(90deg, rgba(56,189,248,0.06) 1px, transparent 1px)',
              backgroundSize: '100% 100%, 36px 36px, 36px 36px',
            }}
          >
            <div
              style={!isDesktop ? { top: 'var(--mobile-subbar-top)' } : { top: '64px' }}
              className="fixed left-1/2 -translate-x-1/2 z-[840] pointer-events-none inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-slate-900/90 text-sky-300 border border-sky-400/30 shadow-lg text-[11px] font-bold"
            >
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
              <span>{is3DMode ? '正在載入 3D 地圖引擎...' : '正在載入 2D 地圖...'}</span>
            </div>
          </div>
        }
      >
        {is3DMode ? (
          <TransitMap3D
            darkMode={darkMode}
            lang={lang}
            routeDetail={routeDetail}
            routeDynamics={routeDynamics}
            showDynamicRouteTraffic={showDynamicRouteTraffic}
            selectedStop={selectedStop}
            destinationStop={destinationStop}
            activeEtas={stopEta?.etas ?? []}
            mtrNetwork={mtrNetwork}
            showMtrNetwork={showMtrNetwork}
            trafficDetectors={traffic?.detectors ?? []}
            showTrafficLayer={showTrafficLayer}
            speedCameras={speedCameras}
            showCameraLayer={showCameraLayer}
            userPosition={userPosition}
            followMe={followMe}
            onUserMapDrag={handleUserMapDrag}
            walkRoute={walkRoute}
            pickLocationMode={pickLocationMode}
            onPickManualLocation={handlePickManualLocation}
            focusPoint={focusPoint}
            isDesktop={isDesktop}
            sidebarOffsetLeft={sidebarOffsetLeft}
            uiMode={uiMode}
            onSelectStop={handleSelectStop}
            onSelectMtrStation={handleSelectMtrStationFromMap}
            onNavigateMtrExit={handleNavigateToMtrExit}
          />
        ) : (
          <TransitMap
            darkMode={darkMode}
            lang={lang}
            routeDetail={routeDetail}
            routeDynamics={routeDynamics}
            showDynamicRouteTraffic={showDynamicRouteTraffic}
            selectedStop={selectedStop}
            destinationStop={destinationStop}
            activeEtas={stopEta?.etas ?? []}
            mtrNetwork={mtrNetwork}
            showMtrNetwork={showMtrNetwork}
            trafficDetectors={traffic?.detectors ?? []}
            showTrafficLayer={showTrafficLayer}
            speedCameras={speedCameras}
            showCameraLayer={showCameraLayer}
            userPosition={userPosition}
            followMe={followMe}
            onUserMapDrag={handleUserMapDrag}
            walkRoute={walkRoute}
            pickLocationMode={pickLocationMode}
            onPickManualLocation={handlePickManualLocation}
            focusPoint={focusPoint}
            isDesktop={isDesktop}
            sidebarOffsetLeft={sidebarOffsetLeft}
            uiMode={uiMode}
            onSelectStop={handleSelectStop}
            onSelectMtrStation={handleSelectMtrStationFromMap}
            onNavigateMtrExit={handleNavigateToMtrExit}
          />
        )}
      </Suspense>

      {/* FLOATING TOAST NOTIFICATION */}
      {toast && (
        <div
          className={`fixed z-[1400] pointer-events-auto ${
            isDesktop
              ? 'top-[62px] right-4 w-[340px]'
              : 'bottom-[74px] left-1/2 -translate-x-1/2 w-[92%] max-w-md'
          }`}
        >
          <div className="px-4 py-3 rounded-2xl bg-slate-900/95 text-white shadow-2xl border border-sky-400/40 backdrop-blur-md flex items-start gap-3">
            <span className="w-8 h-8 rounded-xl bg-sky-500/20 text-sky-400 flex items-center justify-center shrink-0 mt-0.5">
              <Bell className="w-4 h-4" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="text-xs font-extrabold">{toast.title}</div>
              {toast.body && <div className="text-[11px] text-slate-300 mt-0.5 leading-snug">{toast.body}</div>}
            </div>
          </div>
        </div>
      )}

      {/* IPAD & DESKTOP COLLAPSIBLE LEFT TRANSIT CONTROL SIDEBAR (Classic OR iPadOS Touch Glass Card) */}
      {isDesktop && sidebarCollapsed && (
        <button
          type="button"
          onClick={() => setSidebarCollapsed(false)}
          className={`fixed top-4 left-4 z-[900] inline-flex items-center gap-2 px-3.5 py-2.5 shadow-2xl backdrop-blur-xl text-xs font-extrabold cursor-pointer touch-manipulation transition ${
            uiMode === 'touch'
              ? 'rounded-full bg-slate-900/92 hover:bg-slate-800 text-white border border-emerald-400/45'
              : 'rounded-2xl bg-slate-900/95 hover:bg-slate-800 text-white border border-sky-400/40'
          }`}
          title="展開搜尋與路線側欄"
        >
          <PanelLeftOpen className={`w-4 h-4 ${uiMode === 'touch' ? 'text-emerald-400' : 'text-sky-400'}`} />
          <span>
            {uiMode === 'touch'
              ? lang === 'en'
                ? 'Open Touch Panel'
                : '展開觸控面板'
              : lang === 'en'
                ? 'Search & Routes'
                : '展開搜尋 / 路線'}
          </span>
        </button>
      )}

      {isDesktop && !sidebarCollapsed && (
        <aside
          style={{ width: `${sidebarWidthPx}px` }}
          className={`fixed top-4 left-4 bottom-4 z-[900] backdrop-blur-xl shadow-2xl flex flex-col overflow-hidden transition-[width,border-radius] duration-200 ${
            uiMode === 'touch'
              ? 'rounded-[28px] bg-white/94 dark:bg-slate-950/92 border border-emerald-400/30 dark:border-sky-400/25'
              : 'rounded-2xl bg-white/95 dark:bg-slate-950/95 border border-slate-200/90 dark:border-slate-800'
          }`}
        >
          {/* App Brand Header */}
          <div
            className={`px-3.5 xl:px-4 py-3 border-b border-slate-200/80 dark:border-slate-800 flex items-center justify-between gap-2 shrink-0 text-white ${
              uiMode === 'touch'
                ? 'bg-gradient-to-r from-slate-950 via-sky-950 to-emerald-950'
                : 'bg-gradient-to-r from-slate-900 via-slate-900 to-sky-950'
            }`}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <img src="/icons/icon.svg" alt="HK Transit" className="w-8 h-8 rounded-xl shadow shrink-0" />
              <div className="min-w-0">
                <h1 className="text-sm font-black tracking-tight truncate flex items-center gap-1.5">
                  <span>{t.appName}</span>
                  {uiMode === 'touch' ? (
                    <span className="px-1.5 py-0.5 rounded-full bg-emerald-400/20 text-emerald-300 border border-emerald-400/35 text-[9.5px] font-black shrink-0">
                      TOUCH
                    </span>
                  ) : (
                    <span className="inline-block w-2 h-2 rounded-full bg-emerald-400 animate-pulse shrink-0" />
                  )}
                </h1>
                <p className="text-[10px] text-sky-200/85 truncate">{t.appSub}</p>
              </div>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              {uiMode === 'touch' && !showTouchHomeHub && (
                <button
                  type="button"
                  onClick={handleReturnTouchHome}
                  className="px-2 py-1.5 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/35 text-emerald-200 text-[11px] font-extrabold inline-flex items-center gap-1 cursor-pointer transition touch-manipulation"
                  title="返回觸控主頁"
                >
                  <Home className="w-3.5 h-3.5" />
                  <span>{lang === 'en' ? 'Home' : '主頁'}</span>
                </button>
              )}
              {uiMode === 'classic' && (
                <>
                  <button
                    type="button"
                    onClick={cycleLang}
                    className="px-2 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-[11px] font-bold flex items-center gap-1 cursor-pointer transition touch-manipulation"
                    title="切換語言 Language"
                  >
                    <Globe className="w-3.5 h-3.5" />
                    <span>{lang === 'zh-CN' ? '简' : lang === 'zh-HK' ? '繁' : 'EN'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setDarkMode((d) => !d)}
                    className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 cursor-pointer transition touch-manipulation"
                    title="切換深淺色主題"
                  >
                    {darkMode ? <Sun className="w-4 h-4 text-amber-300" /> : <Moon className="w-4 h-4" />}
                  </button>
                </>
              )}
              {(isTablet || uiMode === 'touch') && (
                <button
                  type="button"
                  onClick={() => setSidebarCollapsed(true)}
                  className="p-1.5 rounded-xl bg-white/10 hover:bg-sky-500/30 text-sky-200 cursor-pointer transition touch-manipulation"
                  title="收起側欄查看全屏 3D 地圖"
                  aria-label="收起側欄"
                >
                  <PanelLeftClose className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>

          {showTouchHomeHub ? (
            <TouchHomeHub
              lang={lang}
              query={query}
              onQueryChange={(val) => {
                setQuery(val);
                if (val.trim()) setTouchBrowseActive(true);
              }}
              onSearchFocus={() => setTouchBrowseActive(true)}
              isLocating={isLocating}
              activeAlertsCount={activeAlertsCount}
              onFindNearby={handleFindNearby}
              onPickMode={(m) => {
                setModeFilter(m);
                setTouchBrowseActive(true);
              }}
              onSelectRouteById={handleSelectRouteById}
              onOpenTraffic={() => {
                setTrafficOpen(true);
                if (!traffic) void loadTraffic();
                if (speedCameras.length === 0) void loadCameras();
              }}
              onOpenAlerts={() => setNotifOpen(true)}
            />
          ) : (
            <SearchAndRoutePanel
              lang={lang}
              query={query}
              onQueryChange={setQuery}
              modeFilter={modeFilter}
              onModeFilterChange={setModeFilter}
              searchResult={searchResult}
              placeResults={placeResults}
              isSearching={isSearching}
              nearbyStops={nearbyStops}
              isLocating={isLocating}
              userPosition={userPosition}
              walkTarget={walkTarget}
              onStartWalkToStop={handleStartWalkToStop}
              onStartArToStop={handleStartArToStop}
              onSelectPlaceDestination={handleSelectPlaceDestination}
              onFindNearby={handleFindNearby}
              onClearNearby={() => setNearbyStops(null)}
              routeDetail={routeDetail}
              routeDynamics={routeDynamics}
              isLoadingDynamics={isLoadingDynamics}
              showDynamicRouteTraffic={showDynamicRouteTraffic}
              onToggleDynamicRouteTraffic={() => setShowDynamicRouteTraffic((v) => !v)}
              isLoadingRoute={isLoadingRoute}
              selectedStop={selectedStop}
              destinationStop={destinationStop}
              onSelectDestinationStop={setDestinationStop}
              stopEta={stopEta}
              isLoadingEta={isLoadingEta}
              etaUpdatedAt={etaUpdatedAt}
              onRefreshEta={() => {
                if (selectedStop) void fetchCurrentEta(selectedStop, routeDetail);
                if (routeDetail) void fetchRouteDynamics(routeDetail.route.id);
              }}
              onSelectRoute={handleSelectRoute}
              onSelectRouteById={handleSelectRouteById}
              onSelectStop={handleSelectStop}
              onClearSelection={handleClearSelection}
              onCreateAlert={handleCreateAlert}
              hasAlertForCurrent={hasAlertForCurrent}
              mtrExits={mtrNetwork?.exits}
              onFocusMtrExit={handleFocusMtrExit}
              onNavigateMtrExit={handleNavigateToMtrExit}
            />
          )}
        </aside>
      )}

      {/* TOP-RIGHT FLOATING ACTION & LAYER BAR (CLASSIC MODE vs DEDICATED MOBILE/IPAD TOUCH MODE) */}
      {uiMode === 'touch' ? (
        <>
          {/* TOUCH UI TOP FLOATING GLASS BAR (with 1-tap Original Classic / Mobile-iPad Toggle!) */}
          <div
            className={`fixed z-[875] flex items-center gap-1.5 pointer-events-none ${
              isDesktop
                ? 'top-4 right-4'
                : 'top-0 left-0 right-0 px-safe pt-safe pb-2 bg-gradient-to-b from-slate-950/80 via-slate-950/35 to-transparent justify-between'
            }`}
          >
            {!isDesktop && (
              <div className="pointer-events-auto flex items-center gap-1.5 shrink-0">
                <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-slate-900/92 text-white backdrop-blur-md shadow-lg border border-emerald-400/35">
                  <img src="/icons/icon.svg" alt="HK" className="w-4 h-4 rounded" />
                  <span className="text-[11.5px] font-black tracking-tight">
                    {nativeApp ? 'HK Transit' : 'HK'}
                  </span>
                </div>
                {!nativeApp && (
                  <UiModeToggle
                    uiMode={uiMode}
                    onChangeMode={handleChangeUiMode}
                    lang={lang}
                    compact
                  />
                )}
              </div>
            )}

            <div className="pointer-events-auto flex items-center gap-1.5 shrink-0">
              {isDesktop && !nativeApp && (
                <UiModeToggle
                  uiMode={uiMode}
                  onChangeMode={handleChangeUiMode}
                  lang={lang}
                />
              )}

              <div className="flex items-center gap-1 p-1 rounded-2xl bg-slate-900/92 backdrop-blur-xl border border-white/15 shadow-xl">
                <button
                  type="button"
                  onClick={() => setIs3DMode((v) => !v)}
                  className={`inline-flex items-center gap-1 min-h-[30px] px-2.5 py-1 rounded-xl text-xs font-black transition cursor-pointer touch-manipulation ${
                    is3DMode
                      ? 'bg-gradient-to-r from-sky-500 to-indigo-600 text-white shadow'
                      : 'text-slate-200 hover:bg-white/10'
                  }`}
                  title="切換 3D 線框建築 / 2D 平面地圖"
                >
                  <Box className="w-3.5 h-3.5" />
                  <span>{is3DMode ? '3D' : '2D'}</span>
                </button>

                <button
                  type="button"
                  onClick={cycleLang}
                  className="min-h-[30px] px-2 py-1 rounded-xl text-slate-200 hover:bg-white/10 text-[11px] font-extrabold cursor-pointer touch-manipulation"
                  title="切換語言"
                >
                  {lang === 'zh-CN' ? '简' : lang === 'zh-HK' ? '繁' : 'EN'}
                </button>

                <button
                  type="button"
                  onClick={() => setDarkMode((d) => !d)}
                  className="w-8 h-8 flex items-center justify-center rounded-xl text-slate-200 hover:bg-white/10 cursor-pointer touch-manipulation"
                  title="切換深淺色主題"
                >
                  {darkMode ? <Sun className="w-4 h-4 text-amber-300" /> : <Moon className="w-4 h-4" />}
                </button>
              </div>
            </div>
          </div>

          {/* RIGHT-EDGE VERTICAL THUMB RAIL (Ergonomic 1-Thumb Access on iPhone & 2-Hand Hold on iPad!) */}
          <div
            style={
              !isDesktop
                ? {
                    top: 'var(--mobile-subbar-top)',
                    right: 'max(12px, env(safe-area-inset-right, 0px))',
                  }
                : { top: '116px', right: '16px' }
            }
            className="fixed z-[865] flex flex-col gap-1.5 p-1.5 rounded-2xl bg-slate-900/90 backdrop-blur-xl border border-white/15 shadow-2xl"
          >
            <button
              type="button"
              onClick={handleFindNearby}
              className={`w-10 h-10 md:w-11 md:h-11 rounded-xl flex flex-col items-center justify-center transition cursor-pointer touch-manipulation ${
                isTracking
                  ? 'bg-sky-500 text-slate-950 shadow-md'
                  : 'bg-white/10 text-white hover:bg-white/20 active:bg-sky-500/40'
              }`}
              title="實時 GPS / 指南針定位與附近車站"
              aria-label="實時定位"
            >
              <LocateFixed className={`w-4 h-4 ${isLocating ? 'animate-spin' : ''}`} />
              <span className="text-[8.5px] font-black leading-none mt-0.5">
                {lang === 'en' ? 'GPS' : '定位'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setShowMtrNetwork((v) => !v)}
              className={`w-10 h-10 md:w-11 md:h-11 rounded-xl flex flex-col items-center justify-center transition cursor-pointer touch-manipulation ${
                showMtrNetwork
                  ? 'bg-[#AC2E44] text-white shadow-md'
                  : 'bg-white/10 text-slate-300 hover:bg-white/20'
              }`}
              title="港鐵 10 綫路網及 614 個出入口地標"
              aria-label="港鐵網"
            >
              <TrainFront className="w-4 h-4" />
              <span className="text-[8.5px] font-black leading-none mt-0.5">
                {lang === 'en' ? 'MTR' : '港鐵'}
              </span>
            </button>

            <button
              type="button"
              onClick={handleToggleTrafficLayer}
              className={`w-10 h-10 md:w-11 md:h-11 rounded-xl flex flex-col items-center justify-center transition cursor-pointer touch-manipulation ${
                showTrafficLayer
                  ? 'bg-emerald-500 text-slate-950 shadow-md'
                  : 'bg-white/10 text-slate-300 hover:bg-white/20'
              }`}
              title="主要幹道實時車速圖層"
              aria-label="實時車速"
            >
              <Gauge className="w-4 h-4" />
              <span className="text-[8.5px] font-black leading-none mt-0.5">
                {lang === 'en' ? 'Speed' : '車速'}
              </span>
            </button>

            {isDesktop && (
              <button
                type="button"
                onClick={handleToggleCameraLayer}
                className={`w-11 h-11 rounded-xl flex flex-col items-center justify-center transition cursor-pointer touch-manipulation ${
                  showCameraLayer
                    ? 'bg-amber-400 text-slate-950 shadow-md'
                    : 'bg-white/10 text-slate-300 hover:bg-white/20'
                }`}
                title="全港偵速攝影機位置"
                aria-label="偵速機"
              >
                <Camera className="w-4 h-4" />
                <span className="text-[8.5px] font-black leading-none mt-0.5">
                  {lang === 'en' ? 'Cam' : '偵速'}
                </span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                setTrafficOpen(true);
                if (!traffic) void loadTraffic();
                if (speedCameras.length === 0) void loadCameras();
              }}
              className="w-10 h-10 md:w-11 md:h-11 rounded-xl bg-white/10 text-amber-300 hover:bg-white/20 flex flex-col items-center justify-center transition cursor-pointer touch-manipulation"
              title="實時路況與政府開放數據"
              aria-label="路況"
            >
              <Activity className="w-4 h-4" />
              <span className="text-[8.5px] font-black leading-none mt-0.5 text-slate-200">
                {lang === 'en' ? 'Road' : '路況'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setNotifOpen(true)}
              className="relative w-10 h-10 md:w-11 md:h-11 rounded-xl bg-sky-600/90 hover:bg-sky-500 text-white flex flex-col items-center justify-center transition cursor-pointer touch-manipulation shadow-md"
              title="FCM / PWA 到站推送通知"
              aria-label="到站提醒"
            >
              <Bell className="w-4 h-4" />
              <span className="text-[8.5px] font-black leading-none mt-0.5">
                {lang === 'en' ? 'Alert' : '提醒'}
              </span>
              {activeAlertsCount > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-rose-500 text-white text-[9px] font-black flex items-center justify-center">
                  {activeAlertsCount}
                </span>
              )}
            </button>
          </div>
        </>
      ) : (
        <div
          className={`fixed z-[875] flex items-center gap-1.5 pointer-events-none ${
            isDesktop
              ? 'top-4 right-4'
              : 'top-0 left-0 right-0 px-safe pt-safe pb-2 bg-gradient-to-b from-slate-950/75 via-slate-950/35 to-transparent justify-between'
          }`}
        >
          {!isDesktop && (
            <div className="pointer-events-auto flex items-center gap-1.5 shrink-0">
              <div className="flex items-center gap-1.5 px-2 py-1.5 rounded-xl bg-slate-900/90 text-white backdrop-blur-md shadow-lg border border-white/10">
                <img src="/icons/icon.svg" alt="HK" className="w-4 h-4 rounded" />
                <span className="text-[11px] font-black tracking-tight">HK</span>
              </div>
              <UiModeToggle
                uiMode={uiMode}
                onChangeMode={handleChangeUiMode}
                lang={lang}
                compact
              />
            </div>
          )}

          <div className="pointer-events-auto flex items-center gap-1.5 shrink-0">
            {isDesktop && (
              <UiModeToggle
                uiMode={uiMode}
                onChangeMode={handleChangeUiMode}
                lang={lang}
                compact={isTablet}
              />
            )}

            <button
              type="button"
              onClick={() => setIs3DMode((v) => !v)}
              className={`inline-flex items-center gap-1 min-h-[36px] px-2.5 py-2 rounded-xl text-xs font-black shadow-lg backdrop-blur-md border transition cursor-pointer shrink-0 touch-manipulation ${
                is3DMode
                  ? 'bg-gradient-to-r from-sky-500 to-indigo-600 text-white border-sky-300'
                  : 'bg-white/95 dark:bg-slate-900/95 text-slate-800 dark:text-slate-100 border-slate-200/80 dark:border-slate-700 hover:border-sky-400'
              }`}
              title="切換 3D 線框建築沉浸地圖 / 2D 香港地政署底圖"
            >
              <Box className="w-3.5 h-3.5" />
              <span>{is3DMode ? '3D' : '2D'}</span>
            </button>

            {isDesktop && (
              <>
                <button
                  type="button"
                  onClick={handleToggleTrafficLayer}
                  className={`inline-flex items-center gap-1.5 min-h-[36px] px-2.5 py-2 rounded-xl text-xs font-bold shadow-lg backdrop-blur-md border transition cursor-pointer shrink-0 touch-manipulation ${
                    showTrafficLayer
                      ? 'bg-emerald-600 text-white border-emerald-400'
                      : 'bg-white/95 dark:bg-slate-900/95 text-slate-700 dark:text-slate-200 border-slate-200/80 dark:border-slate-700 hover:border-sky-400'
                  }`}
                  title="主要幹道實時車速圖層"
                >
                  <Gauge className="w-3.5 h-3.5" />
                  <span className="hidden xl:inline">實時車速</span>
                </button>

                <button
                  type="button"
                  onClick={handleToggleCameraLayer}
                  className={`inline-flex items-center gap-1.5 min-h-[36px] px-2.5 py-2 rounded-xl text-xs font-bold shadow-lg backdrop-blur-md border transition cursor-pointer shrink-0 touch-manipulation ${
                    showCameraLayer
                      ? 'bg-amber-500 text-slate-950 border-amber-300'
                      : 'bg-white/95 dark:bg-slate-900/95 text-slate-700 dark:text-slate-200 border-slate-200/80 dark:border-slate-700 hover:border-amber-400'
                  }`}
                  title="顯示全港偵速攝影機"
                >
                  <Camera className="w-3.5 h-3.5" />
                  <span className="hidden xl:inline">偵速機</span>
                </button>
              </>
            )}

            <button
              type="button"
              onClick={() => setShowMtrNetwork((v) => !v)}
              className={`inline-flex items-center gap-1.5 min-h-[36px] px-2.5 py-2 rounded-xl text-xs font-bold shadow-lg backdrop-blur-md border transition cursor-pointer shrink-0 touch-manipulation ${
                showMtrNetwork
                  ? 'bg-[#AC2E44] text-white border-rose-400/60'
                  : 'bg-white/95 dark:bg-slate-900/95 text-slate-700 dark:text-slate-200 border-slate-200/80 dark:border-slate-700'
              }`}
              title="開關港鐵路網及車站出入口地標"
            >
              <TrainFront className="w-3.5 h-3.5" />
              <span className="hidden lg:inline">港鐵網</span>
            </button>

            <button
              type="button"
              onClick={handleFindNearby}
              className={`inline-flex items-center gap-1.5 min-h-[36px] px-2.5 py-2 rounded-xl text-xs font-bold shadow-lg backdrop-blur-md border transition cursor-pointer shrink-0 touch-manipulation ${
                isTracking
                  ? 'bg-sky-600 text-white border-sky-400'
                  : 'bg-white/95 dark:bg-slate-900/95 text-slate-700 dark:text-slate-200 border-slate-200/80 dark:border-slate-700 hover:border-sky-400'
              }`}
              title="實時 GPS / Wi-Fi / 流動數據定位與指南針方向"
            >
              <LocateFixed className={`w-4 h-4 ${isLocating ? 'animate-spin' : ''}`} />
              <span className="hidden lg:inline">{isTracking ? '實時定位中' : '實時定位'}</span>
            </button>

            {!isDesktop && (
              <>
                <button
                  type="button"
                  onClick={cycleLang}
                  className="min-h-[36px] px-2 py-2 rounded-xl bg-white/95 dark:bg-slate-900/95 text-slate-700 dark:text-slate-200 border border-slate-200/80 dark:border-slate-700 shadow-lg text-[11px] font-extrabold cursor-pointer shrink-0 touch-manipulation"
                >
                  {lang === 'zh-CN' ? '简' : lang === 'zh-HK' ? '繁' : 'EN'}
                </button>
                <button
                  type="button"
                  onClick={() => setDarkMode((d) => !d)}
                  className="w-9 h-9 flex items-center justify-center rounded-xl bg-white/95 dark:bg-slate-900/95 text-slate-700 dark:text-slate-200 border border-slate-200/80 dark:border-slate-700 shadow-lg cursor-pointer shrink-0 touch-manipulation"
                >
                  {darkMode ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4" />}
                </button>
              </>
            )}

            {isDesktop && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setTrafficOpen(true);
                    if (!traffic) void loadTraffic();
                    if (speedCameras.length === 0) void loadCameras();
                  }}
                  className="inline-flex items-center gap-1.5 min-h-[36px] px-2.5 xl:px-3 py-2 rounded-xl bg-white/95 dark:bg-slate-900/95 text-slate-800 dark:text-slate-100 border border-slate-200/80 dark:border-slate-700 shadow-lg backdrop-blur-md hover:border-sky-400 text-xs font-bold cursor-pointer touch-manipulation"
                  title="實時路況與政府開放數據源"
                >
                  <Activity className="w-3.5 h-3.5 text-amber-500" />
                  <span className="hidden xl:inline">路況與數據源</span>
                </button>

                <button
                  type="button"
                  onClick={() => setNotifOpen(true)}
                  className="relative inline-flex items-center gap-1.5 min-h-[36px] px-2.5 xl:px-3 py-2 rounded-xl bg-slate-900 dark:bg-sky-600 text-white border border-slate-700 dark:border-sky-400 shadow-lg text-xs font-bold hover:bg-slate-800 dark:hover:bg-sky-500 cursor-pointer touch-manipulation"
                  title="FCM / PWA 到站推送通知"
                >
                  <Bell className="w-3.5 h-3.5" />
                  <span className="hidden xl:inline">FCM / 到站推送</span>
                  {activeAlertsCount > 0 && (
                    <span className="ml-0.5 px-1.5 py-0.2 rounded-full bg-rose-500 text-white text-[10px] font-black tabular-nums">
                      {activeAlertsCount}
                    </span>
                  )}
                </button>

                {deferredPrompt && (
                  <button
                    type="button"
                    onClick={() => void handleInstallPwa()}
                    className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-2 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 shadow-lg text-xs font-black cursor-pointer touch-manipulation"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>PWA</span>
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {/* MOBILE RESPONSIVE BOTTOM SHEET + BOTTOM TAB BAR */}
      {!isDesktop && (
        <>
          {/* Subtle dim backdrop when mobile sheet is expanded full-screen; tap outside to return to map */}
          {sheetSnap === 'full' && (
            <div
              onClick={() => setSheetSnap('peek')}
              className="fixed inset-0 z-[895] bg-slate-950/35 backdrop-blur-[1px] transition-opacity"
              aria-hidden="true"
            />
          )}
          {/* Mobile Swipeable Bottom Sheet Header */}
          <section
            style={{
              bottom: 'calc(54px + env(safe-area-inset-bottom, 0px))',
              maxHeight: 'calc(100dvh - 108px - env(safe-area-inset-top, 0px) - env(safe-area-inset-bottom, 0px))',
              transform: 'translateZ(0)',
            }}
            className={`fixed left-0 right-0 z-[900] backdrop-blur-xl rounded-t-[28px] shadow-[0_-12px_36px_rgba(15,23,42,0.28)] border-t flex flex-col transition-all duration-300 ease-out ${
              uiMode === 'touch'
                ? 'bg-white/95 dark:bg-slate-950/94 border-emerald-400/35 dark:border-sky-400/30'
                : 'bg-white/97 dark:bg-slate-950/97 border-slate-200 dark:border-slate-800'
            } ${sheetHeightClass}`}
          >
            {/* Sheet Drag Handle & Snap Switcher (supports finger swipe up/down AND single tap to expand!) */}
            <div
              onTouchStart={(e) => {
                e.stopPropagation();
                const el = e.currentTarget as HTMLDivElement;
                el.dataset.startY = String(e.touches[0]?.clientY ?? 0);
                el.dataset.justSwiped = '0';
              }}
              onTouchEnd={(e) => {
                e.stopPropagation();
                const el = e.currentTarget as HTMLDivElement;
                const startY = Number(el.dataset.startY ?? 0);
                const endY = e.changedTouches[0]?.clientY ?? startY;
                const dy = endY - startY;
                if (dy < -18) {
                  el.dataset.justSwiped = '1';
                  setSheetSnap((s) => (s === 'peek' ? 'half' : 'full'));
                } else if (dy > 18) {
                  el.dataset.justSwiped = '1';
                  setSheetSnap((s) => (s === 'full' ? 'half' : 'peek'));
                }
              }}
              onClick={(e) => {
                const el = e.currentTarget as HTMLDivElement;
                if (el.dataset.justSwiped === '1') {
                  el.dataset.justSwiped = '0';
                  return;
                }
                setSheetSnap((s) => (s === 'peek' ? 'half' : s === 'half' ? 'full' : 'peek'));
              }}
              className="px-4 pt-2.5 pb-2 flex flex-col gap-1.5 border-b border-slate-100 dark:border-slate-800/80 shrink-0 touch-none cursor-pointer"
            >
              <div className="w-11 h-1.5 rounded-full bg-slate-300 dark:bg-slate-600 mx-auto" />
              <div className="flex items-center justify-between gap-2">
                <div className="text-[11.5px] font-bold text-slate-500 dark:text-slate-300 truncate flex-1 flex items-center gap-1.5">
                  {uiMode === 'touch' && (
                    <span className="px-1.5 py-0.5 rounded-md bg-emerald-500/20 text-emerald-600 dark:text-emerald-300 text-[9.5px] font-black shrink-0">
                      TOUCH
                    </span>
                  )}
                  <span className="truncate">
                    {routeDetail
                      ? `${routeDetail.route.operator} ${routeDetail.route.route} → ${pickLang(
                          lang,
                          routeDetail.route.destTc,
                          routeDetail.route.destSc,
                          routeDetail.route.destEn,
                        )}`
                      : selectedStop
                        ? pickLang(lang, selectedStop.nameTc, selectedStop.nameSc, selectedStop.nameEn)
                        : uiMode === 'touch'
                          ? lang === 'en'
                            ? 'Hong Kong Live Transit · Touch Hub'
                            : '香港實時交通 · 手機 / iPad 觸控版'
                          : '搜尋香港巴士 / 港鐵實時路線'}
                  </span>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {uiMode === 'touch' && !showTouchHomeHub && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleReturnTouchHome();
                        setSheetSnap('half');
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 border border-emerald-400/30 text-[11px] font-extrabold cursor-pointer touch-manipulation"
                    >
                      <Home className="w-3 h-3" />
                      <span>{lang === 'en' ? 'Home' : '主頁'}</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setSheetSnap((s) => (s === 'peek' ? 'half' : s === 'half' ? 'full' : 'peek'));
                    }}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-slate-100 dark:bg-slate-800 active:bg-sky-500/30 text-[11px] font-bold text-slate-700 dark:text-slate-100 cursor-pointer touch-manipulation shrink-0"
                  >
                    {sheetSnap === 'full' ? (
                      <>
                        <ChevronDown className="w-3.5 h-3.5" />
                        <span>收起看地圖</span>
                      </>
                    ) : (
                      <>
                        <ChevronUp className="w-3.5 h-3.5" />
                        <span>{sheetSnap === 'peek' ? '展開搜尋' : '全屏展開'}</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>

            <div className="flex-1 min-h-0 overflow-hidden touch-pan-y flex flex-col">
              {showTouchHomeHub ? (
                <TouchHomeHub
                  lang={lang}
                  query={query}
                  onSearchFocus={() => {
                    setTouchBrowseActive(true);
                    if (sheetSnap === 'peek') setSheetSnap('full');
                  }}
                  onQueryChange={(val) => {
                    setQuery(val);
                    if (val.trim()) setTouchBrowseActive(true);
                    if (sheetSnap === 'peek') setSheetSnap('full');
                  }}
                  isLocating={isLocating}
                  activeAlertsCount={activeAlertsCount}
                  onFindNearby={handleFindNearby}
                  onPickMode={(m) => {
                    setModeFilter(m);
                    setTouchBrowseActive(true);
                    if (sheetSnap === 'peek') setSheetSnap('half');
                  }}
                  onSelectRouteById={handleSelectRouteById}
                  onOpenTraffic={() => {
                    setTrafficOpen(true);
                    if (!traffic) void loadTraffic();
                    if (speedCameras.length === 0) void loadCameras();
                  }}
                  onOpenAlerts={() => setNotifOpen(true)}
                />
              ) : (
                <SearchAndRoutePanel
                  lang={lang}
                  query={query}
                  onSearchInputFocus={() => {
                    if (sheetSnap === 'peek') setSheetSnap('full');
                  }}
                  onQueryChange={(val) => {
                    setQuery(val);
                    if (sheetSnap === 'peek') setSheetSnap('full');
                  }}
                  modeFilter={modeFilter}
                  onModeFilterChange={(m) => {
                    setModeFilter(m);
                    if (sheetSnap === 'peek') setSheetSnap('half');
                  }}
                  searchResult={searchResult}
                  placeResults={placeResults}
                  isSearching={isSearching}
                  nearbyStops={nearbyStops}
                  isLocating={isLocating}
                  userPosition={userPosition}
                  walkTarget={walkTarget}
                  onStartWalkToStop={handleStartWalkToStop}
                  onStartArToStop={handleStartArToStop}
                  onSelectPlaceDestination={handleSelectPlaceDestination}
                  onFindNearby={handleFindNearby}
                  onClearNearby={() => setNearbyStops(null)}
                  routeDetail={routeDetail}
                  routeDynamics={routeDynamics}
                  isLoadingDynamics={isLoadingDynamics}
                  showDynamicRouteTraffic={showDynamicRouteTraffic}
                  onToggleDynamicRouteTraffic={() => setShowDynamicRouteTraffic((v) => !v)}
                  isLoadingRoute={isLoadingRoute}
                  selectedStop={selectedStop}
                  destinationStop={destinationStop}
                  onSelectDestinationStop={setDestinationStop}
                  stopEta={stopEta}
                  isLoadingEta={isLoadingEta}
                  etaUpdatedAt={etaUpdatedAt}
                  onRefreshEta={() => {
                    if (selectedStop) void fetchCurrentEta(selectedStop, routeDetail);
                    if (routeDetail) void fetchRouteDynamics(routeDetail.route.id);
                  }}
                  onSelectRoute={handleSelectRoute}
                  onSelectRouteById={handleSelectRouteById}
                  onSelectStop={handleSelectStop}
                  onClearSelection={handleClearSelection}
                  onCreateAlert={handleCreateAlert}
                  hasAlertForCurrent={hasAlertForCurrent}
                  mtrExits={mtrNetwork?.exits}
                  onFocusMtrExit={handleFocusMtrExit}
                  onNavigateMtrExit={handleNavigateToMtrExit}
                />
              )}
            </div>
          </section>

          {/* Mobile Fixed Bottom Tab Bar */}
          <nav className="fixed bottom-0 left-0 right-0 z-[920] bg-white/97 dark:bg-slate-950/97 backdrop-blur-xl border-t border-slate-200 dark:border-slate-800 px-2 pt-1.5 pb-safe grid grid-cols-4 gap-1">
            <button
              type="button"
              onClick={() => {
                setNotifOpen(false);
                setTrafficOpen(false);
                if (uiMode === 'touch') {
                  if (!showTouchHomeHub) {
                    handleReturnTouchHome();
                    setSheetSnap('half');
                  } else {
                    setSheetSnap((s) => (s === 'peek' ? 'half' : 'full'));
                  }
                } else {
                  setSheetSnap((s) => (s === 'peek' ? 'half' : 'full'));
                }
              }}
              className={`flex flex-col items-center justify-center py-1 rounded-xl text-[10px] font-bold cursor-pointer ${
                sheetSnap !== 'peek' && !notifOpen && !trafficOpen
                  ? uiMode === 'touch'
                    ? 'text-emerald-600 dark:text-emerald-400 bg-emerald-500/10'
                    : 'text-sky-600 dark:text-sky-400'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              {uiMode === 'touch' ? <Home className="w-4 h-4 mb-0.5" /> : <Search className="w-4 h-4 mb-0.5" />}
              <span>{uiMode === 'touch' ? (lang === 'en' ? 'Touch Hub' : '觸控主頁') : t.searchTab}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setNotifOpen(false);
                setTrafficOpen(false);
                setSheetSnap('peek');
              }}
              className={`flex flex-col items-center justify-center py-1 rounded-xl text-[10px] font-bold cursor-pointer ${
                sheetSnap === 'peek' && !notifOpen && !trafficOpen
                  ? 'text-sky-600 dark:text-sky-400'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              <MapIcon className="w-4 h-4 mb-0.5" />
              <span>{t.mapTab}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setTrafficOpen(false);
                setNotifOpen(true);
              }}
              className={`relative flex flex-col items-center justify-center py-1 rounded-xl text-[10px] font-bold cursor-pointer ${
                notifOpen ? 'text-sky-600 dark:text-sky-400' : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              <Bell className="w-4 h-4 mb-0.5" />
              <span>{t.alertsTab}</span>
              {activeAlertsCount > 0 && (
                <span className="absolute top-0.5 right-4 min-w-[16px] h-4 px-1 rounded-full bg-rose-500 text-white text-[9px] font-black flex items-center justify-center">
                  {activeAlertsCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                setNotifOpen(false);
                setTrafficOpen(true);
                if (!traffic) void loadTraffic();
                if (speedCameras.length === 0) void loadCameras();
              }}
              className={`flex flex-col items-center justify-center py-1 rounded-xl text-[10px] font-bold cursor-pointer ${
                trafficOpen ? 'text-sky-600 dark:text-sky-400' : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              <Activity className="w-4 h-4 mb-0.5" />
              <span>{t.trafficTab}</span>
            </button>
          </nav>
        </>
      )}

      {/* REAL-TIME GPS / COMPASS DIRECTION & WALKING GUIDANCE HUD */}
      <LiveWalkGuideCard
        lang={lang}
        isDesktop={isDesktop}
        sidebarOffsetLeft={sidebarOffsetLeft}
        uiMode={uiMode}
        position={userPosition}
        isTracking={isTracking}
        isLocating={isLocating}
        followMe={followMe}
        compassState={compassState}
        errorMsg={locationErrorMsg}
        pickLocationMode={pickLocationMode}
        walkTarget={walkTarget}
        walkRoute={walkRoute}
        targetEtas={stopEta?.etas ?? []}
        onToggleFollow={() => {
          if (userPosition) {
            setFollowMe((prev) => !prev);
            setFocusPoint({ lat: userPosition.lat, lng: userPosition.lng, zoom: 16, ts: Date.now() });
          }
        }}
        onRefreshNearby={() => {
          if (userPosition) void loadNearbyForCoords(userPosition.lat, userPosition.lng, true);
        }}
        onRequestCompass={() => void requestCompassPermission()}
        onUseIpFallback={() => {
          void useIpFallback((pos) => {
            setFocusPoint({ lat: pos.lat, lng: pos.lng, zoom: 15, ts: Date.now() });
            void loadNearbyForCoords(pos.lat, pos.lng, true);
          });
        }}
        onTogglePickMode={() => setPickLocationMode((v) => !v)}
        onOpenArGuide={() => setArOpen(true)}
        onStopWalk={() => {
          setWalkTarget(null);
          setWalkRoute(null);
          setActivePlaceHint(null);
          setArOpen(false);
        }}
        onStopTracking={() => {
          stopTracking();
          setWalkTarget(null);
          setWalkRoute(null);
          setActivePlaceHint(null);
          setArOpen(false);
          setPickLocationMode(false);
        }}
      />

      {/* POKEGUIDE-STYLE LIVE REAR-CAMERA WEBAR 3D WALKING NAVIGATOR */}
      {arOpen && walkTarget && (
        <Suspense fallback={null}>
          <ARWalkNavigator
            open={arOpen}
            lang={lang}
            position={userPosition}
            target={walkTarget}
            walkRoute={walkRoute}
            targetEtas={stopEta?.etas ?? []}
            isLocating={isLocating}
            placeHint={activePlaceHint}
            onClose={() => setArOpen(false)}
            onStartGps={() => void startTracking()}
            onUseIpFallback={() => {
              void useIpFallback((pos) => {
                setFocusPoint({ lat: pos.lat, lng: pos.lng, zoom: 16, ts: Date.now() });
              });
            }}
          />
        </Suspense>
      )}

      {/* FCM + PWA NOTIFICATIONS DRAWER (Lazy-loaded on demand!) */}
      {notifOpen && (
        <Suspense fallback={null}>
          <NotificationsDrawer
            open={notifOpen}
            onClose={() => setNotifOpen(false)}
            permission={permission}
            fcmToken={fcmToken}
            fcmStatusMsg={fcmStatusMsg}
            serverFcmConfigured={serverFcmConfigured}
            firebaseConfig={firebaseConfig}
            onSaveFirebaseConfig={handleSaveFirebaseConfig}
            onEnableNotifications={handleEnableNotifications}
            onSendTestPush={handleSendTestPush}
            alerts={alerts}
            onToggleAlert={handleToggleAlert}
            onDeleteAlert={handleDeleteAlert}
            canInstallPwa={!nativeApp && Boolean(deferredPrompt)}
            onInstallPwa={handleInstallPwa}
          />
        </Suspense>
      )}

      {/* REAL-TIME ROAD TRAFFIC & OPEN DATA HEALTH DRAWER (Lazy-loaded on demand!) */}
      {trafficOpen && (
        <Suspense fallback={null}>
          <TrafficInsightsDrawer
            open={trafficOpen}
            onClose={() => setTrafficOpen(false)}
            lang={lang}
            traffic={traffic}
            cameraCount={speedCameras.length}
            datasets={datasets}
            showTrafficLayer={showTrafficLayer}
            onToggleTrafficLayer={handleToggleTrafficLayer}
            showCameraLayer={showCameraLayer}
            onToggleCameraLayer={handleToggleCameraLayer}
            showMtrNetwork={showMtrNetwork}
            onToggleMtrNetwork={() => setShowMtrNetwork((v) => !v)}
            isLoadingTraffic={isLoadingTraffic}
            onRefreshTraffic={() => void loadTraffic()}
            onFocusDetector={(det: TrafficDetectorPoint) => {
              setShowTrafficLayer(true);
              setFocusPoint({ lat: det.lat, lng: det.lng, zoom: 16, ts: Date.now() });
            }}
          />
        </Suspense>
      )}
    </div>
  );
}
