import { memo, useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { Minus, Plus } from 'lucide-react';
import type {
  EtaItem,
  Language,
  LiveRouteVehicle,
  LiveUserPosition,
  MtrExitItem,
  RouteDetailResponse,
  RouteLiveDynamicsResponse,
  SpeedCamera,
  TrafficDetectorPoint,
  TrafficLevel,
  UnifiedStop,
  WalkRouteResponse,
} from '../../shared/types';
import type { MtrNetworkOverlay } from '../services/api';
import { pickLang } from '../i18n';
import { formatDistance } from '../utils/geo';
import { create2DHumanWithCompassHtml } from '../utils/userAvatarMarker';
import { createVehicleSideSvg } from './VehicleSideIcon';

interface TransitMapProps {
  darkMode: boolean;
  lang: Language;
  routeDetail: RouteDetailResponse | null;
  routeDynamics: RouteLiveDynamicsResponse | null;
  showDynamicRouteTraffic: boolean;
  selectedStop: UnifiedStop | null;
  destinationStop: UnifiedStop | null;
  activeEtas: EtaItem[];
  mtrNetwork: MtrNetworkOverlay | null;
  showMtrNetwork: boolean;
  trafficDetectors: TrafficDetectorPoint[];
  showTrafficLayer: boolean;
  speedCameras: SpeedCamera[];
  showCameraLayer: boolean;
  userPosition: LiveUserPosition | null;
  followMe: boolean;
  onUserMapDrag: () => void;
  walkRoute: WalkRouteResponse | null;
  pickLocationMode: boolean;
  onPickManualLocation: (lat: number, lng: number) => void;
  focusPoint: { lat: number; lng: number; zoom?: number; ts: number } | null;
  isDesktop: boolean;
  sidebarOffsetLeft?: number;
  uiMode?: 'classic' | 'touch';
  onSelectStop: (stop: UnifiedStop) => void;
  onSelectMtrStation: (stationCode: string, lineCode: string) => void;
  onNavigateMtrExit?: (exit: MtrExitItem, openAr: boolean) => void;
}

const TRAFFIC_HEX: Record<TrafficLevel, string> = {
  smooth: '#10b981',
  moderate: '#f59e0b',
  congested: '#ef4444',
};

const TRAFFIC_LABEL_TC: Record<TrafficLevel, string> = {
  smooth: '暢順',
  moderate: '緩慢',
  congested: '擠塞',
};

const TRAFFIC_LABEL_EN: Record<TrafficLevel, string> = {
  smooth: 'Smooth',
  moderate: 'Slow',
  congested: 'Congested',
};

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function cleanStopSignName(raw: string): string {
  return raw
    .replace(/\s*\([A-Z]{1,4}\d{1,4}[A-Z]?\)\s*$/i, '')
    .replace(/\s*\[[A-Z0-9]+\]\s*$/i, '')
    .trim();
}

function interpolateOnPolyline(coords: [number, number][], ratio: number): [number, number] {
  if (coords.length === 0) return [22.308, 114.172];
  if (coords.length === 1 || ratio <= 0) return coords[0];
  if (ratio >= 1) return coords[coords.length - 1];

  let total = 0;
  const segLens: number[] = [];
  for (let i = 1; i < coords.length; i++) {
    const d = Math.hypot(
      (coords[i][0] - coords[i - 1][0]) * 111320,
      (coords[i][1] - coords[i - 1][1]) * 102800,
    );
    segLens.push(d);
    total += d;
  }
  if (total <= 0) return coords[0];
  const target = total * ratio;
  let acc = 0;
  for (let i = 0; i < segLens.length; i++) {
    const seg = segLens[i];
    if (acc + seg >= target && seg > 0) {
      const t = (target - acc) / seg;
      return [
        coords[i][0] + (coords[i + 1][0] - coords[i][0]) * t,
        coords[i][1] + (coords[i + 1][1] - coords[i][1]) * t,
      ];
    }
    acc += seg;
  }
  return coords[coords.length - 1];
}

function TransitMapInner({
  darkMode,
  lang,
  routeDetail,
  routeDynamics,
  showDynamicRouteTraffic,
  selectedStop,
  destinationStop,
  mtrNetwork,
  showMtrNetwork,
  trafficDetectors,
  showTrafficLayer,
  speedCameras,
  showCameraLayer,
  userPosition,
  followMe,
  onUserMapDrag,
  walkRoute,
  pickLocationMode,
  onPickManualLocation,
  focusPoint,
  isDesktop,
  sidebarOffsetLeft = 450,
  uiMode = 'classic',
  onSelectStop,
  onSelectMtrStation,
  onNavigateMtrExit,
}: TransitMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const baseTileGroupRef = useRef<L.LayerGroup | null>(null);

  const mtrLayerRef = useRef<L.LayerGroup | null>(null);
  const mtrExitLayerRef = useRef<L.LayerGroup | null>(null);
  const routeLayerRef = useRef<L.LayerGroup | null>(null);
  const vehicleLayerRef = useRef<L.LayerGroup | null>(null);
  const standaloneStopLayerRef = useRef<L.LayerGroup | null>(null);
  const trafficLayerRef = useRef<L.LayerGroup | null>(null);
  const cameraLayerRef = useRef<L.LayerGroup | null>(null);
  const walkLayerRef = useRef<L.LayerGroup | null>(null);
  const userLayerRef = useRef<L.LayerGroup | null>(null);
  const userMarkerRef = useRef<L.Marker | null>(null);
  const userAccuracyCircleRef = useRef<L.Circle | null>(null);

  // Initialize Leaflet map once
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = L.map(containerRef.current, {
      center: [22.308, 114.172],
      zoom: 12,
      minZoom: 10,
      maxZoom: 18,
      zoomControl: false,
      dragging: true,
      touchZoom: true,
      doubleClickZoom: true,
      scrollWheelZoom: true,
      bounceAtZoomLimits: false,
      preferCanvas: true,
    });

    if (window.innerWidth >= 1024) {
      L.control.zoom({ position: 'bottomright' }).addTo(map);
    }

    baseTileGroupRef.current = L.layerGroup().addTo(map);
    mtrLayerRef.current = L.layerGroup().addTo(map);
    mtrExitLayerRef.current = L.layerGroup().addTo(map);
    trafficLayerRef.current = L.layerGroup().addTo(map);
    cameraLayerRef.current = L.layerGroup().addTo(map);
    routeLayerRef.current = L.layerGroup().addTo(map);
    standaloneStopLayerRef.current = L.layerGroup().addTo(map);
    vehicleLayerRef.current = L.layerGroup().addTo(map);
    walkLayerRef.current = L.layerGroup().addTo(map);
    userLayerRef.current = L.layerGroup().addTo(map);

    mapRef.current = map;

    const handleResize = () => map.invalidateSize();
    window.addEventListener('resize', handleResize);
    return () => {
      window.removeEventListener('resize', handleResize);
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Load OpenStreetMap base + Official Hong Kong Government LandsD Basemap & Labels (zero API key)
  useEffect(() => {
    const group = baseTileGroupRef.current;
    if (!group) return;
    group.clearLayers();

    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      opacity: 0.9,
      attribution: '&copy; OpenStreetMap · Basemap &copy; HKSAR LandsD · Data: DATA.GOV.HK',
    }).addTo(group);

    L.tileLayer('https://mapapi.geodata.gov.hk/gs/api/v1.0.0/xyz/basemap/WGS84/{z}/{x}/{y}.png', {
      maxZoom: 19,
      minZoom: 10,
      bounds: [
        [22.13, 113.82],
        [22.58, 114.45],
      ],
    }).addTo(group);

    const labelLang = lang === 'en' ? 'en' : 'tc';
    L.tileLayer(
      `https://mapapi.geodata.gov.hk/gs/api/v1.0.0/xyz/label/hk/${labelLang}/WGS84/{z}/{x}/{y}.png`,
      {
        maxZoom: 19,
        minZoom: 10,
        bounds: [
          [22.13, 113.82],
          [22.58, 114.45],
        ],
      },
    ).addTo(group);
  }, [lang]);

  // Render full MTR background rail network overlay
  useEffect(() => {
    const group = mtrLayerRef.current;
    if (!group) return;
    group.clearLayers();

    if (!showMtrNetwork || !mtrNetwork) return;

    // Slight lat/lng parallel visual offset in 2D Leaflet so AEL Teal, TCL Orange, KTL Green & TWL Red never completely overlap each other
    const offset2D: Record<string, [number, number]> = {
      AEL: [0.00055, 0.00055],
      TCL: [-0.00055, -0.00055],
      KTL: [0.00035, 0.00045],
      TWL: [-0.00035, -0.00045],
    };
    const shiftCoords = (coords: [number, number][], code: string): [number, number][] => {
      const off = offset2D[code];
      if (!off) return coords;
      return coords.map(([lat, lng]) => [lat + off[0], lng + off[1]]);
    };

    const dimmed = Boolean(routeDetail);
    const lineOpacity = dimmed ? 0.28 : 0.85;
    const lineWeight = dimmed ? 3 : 4.5;

    for (const line of mtrNetwork.lines) {
      if (line.coordinates.length >= 2) {
        L.polyline(shiftCoords(line.coordinates, line.code), {
          color: line.color,
          weight: lineWeight,
          opacity: lineOpacity,
          lineCap: 'round',
          lineJoin: 'round',
        }).addTo(group);
      }
      for (const br of line.branches) {
        if (br.length >= 2) {
          L.polyline(shiftCoords(br, line.code), {
            color: line.color,
            weight: lineWeight,
            opacity: lineOpacity,
            lineCap: 'round',
          }).addTo(group);
        }
      }
    }

    for (const st of mtrNetwork.stations) {
      const isInterchange = st.lines.length > 1;
      const marker = L.circleMarker([st.lat, st.lng], {
        radius: isInterchange ? (dimmed ? 4 : 5.5) : dimmed ? 3 : 4,
        color: darkMode ? '#0f172a' : '#ffffff',
        weight: isInterchange ? 2 : 1.5,
        fillColor:
          mtrNetwork.lines.find((l) => l.code === st.lines[0])?.color ?? '#AC2E44',
        fillOpacity: dimmed ? 0.35 : 0.92,
      });

      const title = pickLang(lang, st.nameTc, st.nameSc, st.nameEn);
      marker.bindTooltip(`${title} (${st.lines.join('/')})`, {
        direction: 'top',
        offset: [0, -6],
      });
      marker.on('click', () => {
        onSelectMtrStation(st.code, st.lines[0]);
      });
      marker.addTo(group);
    }
  }, [mtrNetwork, showMtrNetwork, routeDetail, darkMode, lang, onSelectMtrStation]);

  // Render viewport-culled Hong Kong MTR Station Exits & Landmarks on 2D Map
  useEffect(() => {
    const map = mapRef.current;
    const group = mtrExitLayerRef.current;
    if (!map || !group) return;

    const renderVisibleExits = () => {
      group.clearLayers();
      if (!showMtrNetwork || !mtrNetwork?.exits || mtrNetwork.exits.length === 0) return;

      const z = map.getZoom();
      const focusedStationCode = selectedStop?.mode === 'MTR' ? selectedStop.stopId : null;
      if (z < 14.3 && !focusedStationCode) return;

      const bounds = map.getBounds().pad(0.15);
      const stByCode = new Map(mtrNetwork.stations.map((s) => [s.code, s]));

      for (const ex of mtrNetwork.exits) {
        const isFocused = focusedStationCode === ex.stationCode;
        if (!isFocused && (z < 14.3 || !bounds.contains([ex.lat, ex.lng]))) continue;

        const st = stByCode.get(ex.stationCode);
        const lm = pickLang(lang, ex.landmarkTc, ex.landmarkSc, ex.landmarkEn);
        const shortLm =
          lm && z >= 14.6
            ? lang === 'en'
              ? lm.length > 16
                ? `${lm.slice(0, 15)}…`
                : lm
              : lm.length > 8
                ? `${lm.slice(0, 8)}…`
                : lm
            : isFocused && lm
              ? lm.slice(0, 9)
              : '';
        const acc = ex.accessible ? '♿' : '';

        if (st) {
          L.polyline(
            [
              [st.lat, st.lng],
              [ex.lat, ex.lng],
            ],
            {
              color: isFocused ? '#059669' : '#10b981',
              weight: isFocused ? 2 : 1.3,
              opacity: isFocused ? 0.72 : 0.4,
              dashArray: '3 5',
              interactive: false,
            },
          ).addTo(group);
        }

        const icon = L.divIcon({
          className: '',
          iconSize: [24, 22],
          iconAnchor: [12, 11],
          html: `
            <div style="
              display:inline-flex;align-items:center;gap:4px;
              background:#065f46;color:#fefce8;
              border:${isFocused ? '2px solid #fef08a' : '1.5px solid #fde047'};
              border-radius:7px;padding:1.5px 6px;
              box-shadow:0 3px 10px rgba(2,44,34,0.45);
              white-space:nowrap;cursor:pointer;transform:translate(-35%, -20%);
            ">
              <span style="font-size:10.5px;font-weight:900;color:#fde047;">${escapeHtml(ex.ref)}${acc}</span>
              ${
                shortLm
                  ? `<span style="font-size:10px;font-weight:800;color:#ffffff;">${escapeHtml(shortLm)}</span>`
                  : ''
              }
            </div>
          `,
        });

        const exitMarker = L.marker([ex.lat, ex.lng], {
          icon,
          zIndexOffset: isFocused ? 860 : 420,
        });

        const stTitle = st ? pickLang(lang, st.nameTc, st.nameSc, st.nameEn) : ex.stationCode;
        const popupEl = document.createElement('div');
        popupEl.style.cssText = 'min-width:195px;font-family:inherit;color:#0f172a;';
        popupEl.innerHTML = `
          <div style="display:flex;align-items:center;gap:6px;">
            <span style="padding:1.5px 6px;border-radius:5px;background:#065f46;border:1.5px solid #facc15;color:#fefce8;font-size:11px;font-weight:900;">
              ${escapeHtml(lang === 'en' ? `Exit ${ex.ref}` : `${ex.ref} 出口`)}${acc}
            </span>
            <span style="font-size:12px;font-weight:800;">🚇 ${escapeHtml(stTitle)}${lang === 'en' ? '' : '站'}</span>
          </div>
          ${lm ? `<div style="margin-top:5px;font-size:12px;font-weight:800;color:#065f46;">📍 ${escapeHtml(lm)}</div>` : ''}
          <div style="margin-top:8px;display:flex;gap:6px;">
            <button type="button" data-2d-exit-walk style="flex:1;padding:4px 7px;border-radius:7px;background:#0284c7;color:#fff;font-size:11px;font-weight:800;border:none;cursor:pointer;">
              🚶 ${lang === 'en' ? 'Walk' : '步行導航'}
            </button>
            <button type="button" data-2d-exit-ar style="flex:1;padding:4px 7px;border-radius:7px;background:#10b981;color:#022c22;font-size:11px;font-weight:900;border:none;cursor:pointer;">
              📷 ${lang === 'en' ? 'AR' : 'AR 實景'}
            </button>
          </div>
        `;
        popupEl.querySelector('[data-2d-exit-walk]')?.addEventListener('click', () => {
          map.closePopup();
          onNavigateMtrExit?.(ex, false);
        });
        popupEl.querySelector('[data-2d-exit-ar]')?.addEventListener('click', () => {
          map.closePopup();
          onNavigateMtrExit?.(ex, true);
        });
        exitMarker.bindPopup(popupEl);
        exitMarker.addTo(group);
      }
    };

    renderVisibleExits();
    map.on('moveend', renderVisibleExits);
    map.on('zoomend', renderVisibleExits);
    return () => {
      map.off('moveend', renderVisibleExits);
      map.off('zoomend', renderVisibleExits);
    };
  }, [mtrNetwork, showMtrNetwork, selectedStop, lang, onNavigateMtrExit]);

  // Render active Route polyline (with Dynamic Traffic Color Segments!) & numbered stops
  useEffect(() => {
    const group = routeLayerRef.current;
    const map = mapRef.current;
    if (!group || !map) return;
    group.clearLayers();

    if (!routeDetail) return;

    const { route, stops, geometry } = routeDetail;
    const routeColor = route.color || '#E31E24';
    const hasSegments =
      showDynamicRouteTraffic &&
      routeDynamics &&
      routeDynamics.routeId === route.id &&
      routeDynamics.segments.length > 0;

    // Determine optional user journey segment span (from selectedStop to destinationStop)
    const fromIdx = selectedStop
      ? stops.findIndex((s) => s.stopId === selectedStop.stopId && s.mode === selectedStop.mode)
      : -1;
    const toIdx = destinationStop
      ? stops.findIndex((s) => s.stopId === destinationStop.stopId && s.mode === destinationStop.mode)
      : -1;
    const hasJourneySpan = fromIdx >= 0 && toIdx >= 0 && fromIdx !== toIdx;
    const spanMin = Math.min(fromIdx, toIdx);
    const spanMax = Math.max(fromIdx, toIdx);

    if (hasSegments) {
      // Draw subtle operator brand outer casing along entire route
      if (geometry.length >= 2) {
        L.polyline(geometry, {
          color: routeColor,
          weight: 11,
          opacity: 0.42,
          lineCap: 'round',
          lineJoin: 'round',
        }).addTo(group);
      }

      // Draw each stop-to-stop segment in its LIVE TRAFFIC COLOR!
      routeDynamics.segments.forEach((seg, segIndex) => {
        if (seg.coordinates.length < 2) return;
        const inJourney = hasJourneySpan && segIndex >= spanMin && segIndex < spanMax;
        const segColor = TRAFFIC_HEX[seg.status];

        // Extra bright halo when part of the user's selected From -> To journey
        if (inJourney) {
          L.polyline(seg.coordinates, {
            color: '#38bdf8',
            weight: 15,
            opacity: 0.55,
            lineCap: 'round',
            lineJoin: 'round',
          }).addTo(group);
        }

        // Crisp dark/white separator stroke
        L.polyline(seg.coordinates, {
          color: darkMode ? '#0f172a' : '#ffffff',
          weight: inJourney ? 9.5 : 8,
          opacity: 0.92,
          lineCap: 'round',
          lineJoin: 'round',
        }).addTo(group);

        // Live Traffic Speed Ribbon
        const segLine = L.polyline(seg.coordinates, {
          color: segColor,
          weight: inJourney ? 6.5 : 5.5,
          opacity: 0.98,
          lineCap: 'round',
          lineJoin: 'round',
        }).addTo(group);

        // Animated flow dashes (slower/denser feel visually)
        L.polyline(seg.coordinates, {
          color: '#ffffff',
          weight: 1.8,
          opacity: 0.72,
          dashArray: seg.status === 'congested' ? '3 14' : '6 20',
          className: 'hk-route-flow',
          interactive: false,
        }).addTo(group);

        const stLabel = lang === 'en' ? TRAFFIC_LABEL_EN[seg.status] : TRAFFIC_LABEL_TC[seg.status];
        const srcText =
          seg.speedSource === 'detector'
            ? `實測探測器${seg.detectorName ? ` (${seg.detectorName})` : ''}`
            : seg.speedSource === 'rail-live'
              ? '鐵路實時車務'
              : '區域路況推算';
        const delayLine =
          seg.delayMinutes >= 0.4
            ? `<div style="color:#ef4444;font-weight:700;margin-top:2px;">⚠ 交通延誤約 +${seg.delayMinutes} 分鐘</div>`
            : '';

        segLine.bindTooltip(
          `<div style="font-size:12px;line-height:1.4;">
            <div style="font-weight:800;color:${segColor};">● #${seg.fromSeq} → #${seg.toSeq} · ${stLabel} (${seg.speedKmh} km/h)</div>
            <div>預計段內行車：<b>${seg.estimatedMinutes} 分鐘</b> (${(seg.distanceMeters / 1000).toFixed(2)} km)</div>
            <div style="font-size:10.5px;color:#64748b;">來源：${escapeHtml(srcText)}</div>
            ${delayLine}
          </div>`,
          { sticky: true, direction: 'top', offset: [0, -8] },
        );
      });
    } else if (geometry.length >= 2) {
      // Standard operator brand color mode
      L.polyline(geometry, {
        color: darkMode ? '#0f172a' : '#ffffff',
        weight: 10,
        opacity: 0.92,
        lineCap: 'round',
        lineJoin: 'round',
      }).addTo(group);

      L.polyline(geometry, {
        color: routeColor,
        weight: 6,
        opacity: 0.96,
        lineCap: 'round',
        lineJoin: 'round',
      }).addTo(group);

      L.polyline(geometry, {
        color: '#ffffff',
        weight: 2,
        opacity: 0.72,
        dashArray: '6 22',
        className: 'hk-route-flow',
      }).addTo(group);
    }

    // Draw MTR branch spur if applicable
    if (route.mode === 'MTR' && mtrNetwork) {
      const mLine = mtrNetwork.lines.find((l) => l.code === route.route);
      for (const br of mLine?.branches ?? []) {
        if (br.length >= 2) {
          L.polyline(br, { color: darkMode ? '#0f172a' : '#ffffff', weight: 10, opacity: 0.9 }).addTo(group);
          L.polyline(br, { color: routeColor, weight: 6, opacity: 0.95 }).addTo(group);
        }
      }
    }

    // Render every stop along route (with visible Stop # + Stop/Station Name across ALL transport modes!)
    const isRailOrFerry = route.mode === 'MTR' || route.mode === 'LRT' || route.mode === 'FERRY';
    const labelRefs: { marker: L.Marker; idx: number; alwaysShowName: boolean }[] = [];

    stops.forEach((stop, index) => {
      const isSelected = selectedStop?.stopId === stop.stopId && selectedStop?.mode === stop.mode;
      const isDest = destinationStop?.stopId === stop.stopId && destinationStop?.mode === stop.mode;
      const isStart = index === 0;
      const isEnd = index === stops.length - 1;
      const label = pickLang(lang, stop.nameTc, stop.nameSc, stop.nameEn);
      const shortLabel = cleanStopSignName(label);

      const size = isSelected || isDest ? 26 : isStart || isEnd ? 23 : 19;
      const numBg = isSelected
        ? '#0284c7'
        : isDest
          ? '#7c3aed'
          : isStart
            ? '#059669'
            : routeColor;
      const pillBg = isSelected
        ? '#0284c7'
        : isDest
          ? '#7c3aed'
          : darkMode
            ? 'rgba(15, 23, 42, 0.92)'
            : 'rgba(255, 255, 255, 0.95)';
      const pillText = isSelected || isDest ? '#ffffff' : darkMode ? '#f8fafc' : '#0f172a';
      const borderColor = isSelected || isDest ? '#ffffff' : routeColor;

      const icon = L.divIcon({
        className: '',
        iconSize: [size, size],
        iconAnchor: [size / 2, size / 2],
        html: `
          <div style="position:relative;width:${size}px;height:${size}px;display:flex;align-items:center;">
            ${
              isSelected || isDest
                ? `<span class="hk-pulse-ring" style="position:absolute;inset:-4px;border-radius:9999px;background:${isDest ? '#7c3aed' : '#0284c7'};opacity:0.45;"></span>`
                : ''
            }
            <div data-2d-stop-pill style="
              position:relative;
              display:inline-flex;align-items:center;gap:4px;
              background:${pillBg};color:${pillText};
              border:${isSelected || isDest ? '2.5px' : '1.8px'} solid ${borderColor};
              border-radius:9999px;
              padding:1.5px 7px 1.5px 2px;
              box-shadow:0 3px 10px rgba(15,23,42,0.32);
              white-space:nowrap;cursor:pointer;
            ">
              <span style="
                min-width:${size - 4}px;height:${size - 4}px;
                padding:0 3px;
                border-radius:9999px;
                background:${numBg};color:#ffffff;
                display:inline-flex;align-items:center;justify-content:center;
                font-size:${isSelected || isDest ? '10.5px' : '9.5px'};
                font-weight:900;line-height:1;
              ">${stop.seq ?? index + 1}</span>
              <span data-2d-stop-name style="
                font-size:${isSelected || isDest ? '11px' : '10px'};
                font-weight:800;line-height:1.15;
                max-width:136px;overflow:hidden;text-overflow:ellipsis;
              ">${escapeHtml(shortLabel)}</span>
            </div>
          </div>
        `,
      });

      const marker = L.marker([stop.lat, stop.lng], {
        icon,
        zIndexOffset: isSelected || isDest ? 900 : isStart || isEnd ? 500 : 200,
      });

      const badgeText = isSelected ? ' [上車站]' : isDest ? ' [目的地]' : '';
      marker.bindTooltip(
        `<div style="font-weight:700;font-size:12px;">#${stop.seq ?? index + 1} ${escapeHtml(label)}${badgeText}</div>`,
        { direction: 'top', offset: [0, -12] },
      );

      marker.on('click', () => {
        onSelectStop(stop);
      });

      marker.addTo(group);
      labelRefs.push({
        marker,
        idx: index,
        alwaysShowName: isSelected || isDest || isStart || isEnd,
      });
    });

    const sync2DStopNames = () => {
      const m = mapRef.current;
      if (!m) return;
      const z = m.getZoom();
      const step = isRailOrFerry ? (z >= 11.5 ? 1 : 2) : z >= 13.5 ? 1 : z >= 12.5 ? 2 : z >= 11.5 ? 4 : 999;
      for (const item of labelRefs) {
        const el = item.marker.getElement();
        const nameEl = el?.querySelector('[data-2d-stop-name]') as HTMLElement | null;
        const pillEl = el?.querySelector('[data-2d-stop-pill]') as HTMLElement | null;
        if (nameEl) {
          const show = item.alwaysShowName || item.idx % step === 0;
          nameEl.style.display = show ? 'inline-block' : 'none';
          if (pillEl) pillEl.style.padding = show ? '1.5px 7px 1.5px 2px' : '1.5px';
        }
      }
    };

    sync2DStopNames();
    const mInstance = mapRef.current;
    mInstance?.on('zoomend', sync2DStopNames);
    return () => {
      mInstance?.off('zoomend', sync2DStopNames);
    };
  }, [
    routeDetail,
    routeDynamics,
    showDynamicRouteTraffic,
    selectedStop,
    destinationStop,
    darkMode,
    lang,
    mtrNetwork,
    onSelectStop,
  ]);

  // Fit bounds only when routeDetail.route.id changes
  const lastFittedRouteIdRef = useRef<string | null>(null);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !routeDetail) {
      lastFittedRouteIdRef.current = null;
      return;
    }
    if (lastFittedRouteIdRef.current === routeDetail.route.id) return;
    lastFittedRouteIdRef.current = routeDetail.route.id;

    const pts: [number, number][] =
      routeDetail.geometry.length >= 2
        ? routeDetail.geometry
        : routeDetail.stops.map((s) => [s.lat, s.lng]);
    if (pts.length >= 2) {
      const bounds = L.latLngBounds(pts);
      const mobileBottomPad = Math.min(Math.round(window.innerHeight * 0.56) + 56, window.innerHeight - 160);
      map.fitBounds(bounds, {
        paddingTopLeft: isDesktop ? [Math.max(40, sidebarOffsetLeft), 70] : [24, 72],
        paddingBottomRight: isDesktop ? [60, 50] : [24, Math.max(mobileBottomPad, 280)],
        maxZoom: 15,
        animate: true,
      });
    } else if (pts.length === 1) {
      map.setView(pts[0], 15, { animate: true });
    }
  }, [routeDetail, isDesktop, sidebarOffsetLeft]);

  // Render ALL LIVE MOVING VEHICLES (MTR trains, Buses, Minibuses, LRT, Ferries) with smooth 1-second interpolation!
  useEffect(() => {
    const group = vehicleLayerRef.current;
    if (!group) return;
    group.clearLayers();

    if (!routeDetail || !routeDynamics || routeDynamics.routeId !== routeDetail.route.id) return;
    if (routeDynamics.vehicles.length === 0) return;

    const geom: [number, number][] =
      routeDetail.geometry.length >= 2
        ? routeDetail.geometry
        : routeDetail.stops.map((s) => [s.lat, s.lng]);

    const color = routeDetail.route.color || '#E31E24';
    const createdAt = Date.now();

    const tracked: { marker: L.Marker; vehicle: LiveRouteVehicle }[] = [];

    for (const v of routeDynamics.vehicles) {
      const dotColor = TRAFFIC_HEX[v.trafficStatus];
      const arrow = v.direction === 'REVERSE' ? '◀' : '▶';
      const isRev = v.direction === 'REVERSE';
      const pillBg = isRev ? '#1e293b' : '#0f172a';
      const borderCol = isRev ? '#38bdf8' : color;
      const etaLabel = v.etaToNextStopMin < 0.7 ? '進站' : `${Math.round(v.etaToNextStopMin)}m`;

      const icon = L.divIcon({
        className: '',
        iconSize: [88, 28],
        iconAnchor: [44, 14],
        html: `
          <div style="
            display:inline-flex;align-items:center;gap:4px;
            background:${pillBg};color:#ffffff;
            border:2px solid ${borderCol};
            border-radius:9999px;padding:2.5px 7px;
            font-size:10.5px;font-weight:800;white-space:nowrap;
            box-shadow:0 6px 16px rgba(15,23,42,0.45);
          ">
            <span style="width:7px;height:7px;border-radius:9999px;background:${dotColor};box-shadow:0 0 6px ${dotColor};display:inline-block;flex-shrink:0;"></span>
            ${isRev ? `<span style="font-size:8.5px;color:#7dd3fc;">${arrow}</span>` : ''}
            <span style="display:inline-flex;align-items:center;">${createVehicleSideSvg(v.mode, color, isRev, 22, 13)}</span>
            ${!isRev ? `<span style="font-size:8.5px;opacity:0.85;">${arrow}</span>` : ''}
            <span style="color:#fde047;">${escapeHtml(etaLabel)}</span>
          </div>
        `,
      });

      const marker = L.marker([v.lat, v.lng], { icon, zIndexOffset: 1150 });
      const dirTxt = lang === 'en' ? v.directionLabelEn : v.directionLabelTc;
      const nextStopTxt = lang === 'en' ? v.nextStopNameEn : v.nextStopNameTc;
      const statusTxt = lang === 'en' ? TRAFFIC_LABEL_EN[v.trafficStatus] : TRAFFIC_LABEL_TC[v.trafficStatus];

      marker.bindTooltip(
        `<div style="font-size:12px;line-height:1.4;">
          <div style="font-weight:800;">${escapeHtml(routeDetail.route.operator)} ${escapeHtml(v.route)} · ${escapeHtml(dirTxt)}</div>
          <div>下站：<b>${escapeHtml(nextStopTxt)}</b>（約 ${v.etaToNextStopMin} 分鐘）</div>
          <div style="font-size:11px;color:${dotColor};font-weight:700;">● 當前路段交通：${statusTxt}${v.platform ? ` · ${v.platform}號台` : ''}</div>
        </div>`,
        { direction: 'top', offset: [0, -14] },
      );

      marker.addTo(group);
      tracked.push({ marker, vehicle: v });
    }

    // Smooth live movement tick every 1 second along the exact route geometry!
    const tick = window.setInterval(() => {
      const elapsedSec = (Date.now() - createdAt) / 1000;
      for (const item of tracked) {
        const nextRatio = Math.min(
          0.995,
          Math.max(0.005, item.vehicle.progressRatio + item.vehicle.speedProgressPerSec * elapsedSec),
        );
        const [lat, lng] = interpolateOnPolyline(geom, nextRatio);
        item.marker.setLatLng([lat, lng]);
      }
    }, 1000);

    return () => {
      window.clearInterval(tick);
    };
  }, [routeDetail, routeDynamics, lang]);

  // Render standalone stop marker when user selects a stop without an active route
  useEffect(() => {
    const group = standaloneStopLayerRef.current;
    const map = mapRef.current;
    if (!group || !map) return;
    group.clearLayers();

    if (!selectedStop || routeDetail) return;

    const icon = L.divIcon({
      className: '',
      iconSize: [34, 34],
      iconAnchor: [17, 17],
      html: `
        <div style="position:relative;width:34px;height:34px;display:flex;align-items:center;justify-content:center;">
          <span class="hk-pulse-ring" style="position:absolute;inset:-4px;border-radius:9999px;background:#0284c7;opacity:0.45;"></span>
          <span style="width:22px;height:22px;border-radius:9999px;background:#0284c7;border:3px solid #ffffff;box-shadow:0 4px 12px rgba(2,132,199,0.5);"></span>
        </div>
      `,
    });

    const title = pickLang(lang, selectedStop.nameTc, selectedStop.nameSc, selectedStop.nameEn);
    L.marker([selectedStop.lat, selectedStop.lng], { icon, zIndexOffset: 1000 })
      .bindTooltip(escapeHtml(title), { permanent: true, direction: 'top', offset: [0, -16] })
      .addTo(group);

    map.setView([selectedStop.lat, selectedStop.lng], Math.max(map.getZoom(), 15), {
      animate: true,
    });
  }, [selectedStop, routeDetail, lang]);

  // Render Strategic / Major Roads live traffic detectors layer
  useEffect(() => {
    const group = trafficLayerRef.current;
    if (!group) return;
    group.clearLayers();

    if (!showTrafficLayer || trafficDetectors.length === 0) return;

    for (const det of trafficDetectors) {
      const color =
        det.status === 'congested'
          ? '#ef4444'
          : det.status === 'moderate'
            ? '#f59e0b'
            : det.status === 'smooth'
              ? '#10b981'
              : '#64748b';

      const statusLabel =
        det.status === 'congested'
          ? '擠塞 Congested'
          : det.status === 'moderate'
            ? '緩慢 Slow'
            : det.status === 'smooth'
              ? '暢順 Smooth'
              : '未知';

      const marker = L.circleMarker([det.lat, det.lng], {
        radius: det.status === 'congested' ? 7 : 5.5,
        color: '#ffffff',
        weight: 1.5,
        fillColor: color,
        fillOpacity: 0.9,
      });

      const roadTitle = lang === 'en' ? det.roadNameEn : det.roadNameTc;
      marker.bindPopup(`
        <div style="padding:10px 12px;font-family:inherit;">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:4px;">
            <span style="font-size:11px;font-weight:700;color:${color};text-transform:uppercase;">● ${statusLabel}</span>
            <span style="font-size:10px;color:#64748b;">${escapeHtml(det.id)}</span>
          </div>
          <div style="font-weight:700;font-size:13px;color:#0f172a;margin-bottom:6px;">${escapeHtml(roadTitle)}</div>
          <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:6px;background:#f8fafc;border-radius:8px;padding:6px;text-align:center;">
            <div>
              <div style="font-size:10px;color:#64748b;">平均車速</div>
              <div style="font-weight:800;font-size:14px;color:${color};">${det.speedKmh ?? '--'} <span style="font-size:10px;">km/h</span></div>
            </div>
            <div>
              <div style="font-size:10px;color:#64748b;">流量</div>
              <div style="font-weight:700;font-size:13px;color:#0f172a;">${det.volume ?? '--'}</div>
            </div>
            <div>
              <div style="font-size:10px;color:#64748b;">佔用率</div>
              <div style="font-weight:700;font-size:13px;color:#0f172a;">${det.occupancy ?? '--'}%</div>
            </div>
          </div>
        </div>
      `);
      marker.addTo(group);
    }
  }, [trafficDetectors, showTrafficLayer, lang]);

  // Render Speed Enforcement Cameras layer
  useEffect(() => {
    const group = cameraLayerRef.current;
    if (!group) return;
    group.clearLayers();

    if (!showCameraLayer || speedCameras.length === 0) return;

    for (const cam of speedCameras) {
      const icon = L.divIcon({
        className: '',
        iconSize: [22, 22],
        iconAnchor: [11, 11],
        html: `<div style="width:22px;height:22px;border-radius:6px;background:#1e293b;border:2px solid #f59e0b;color:#fbbf24;display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:800;box-shadow:0 2px 6px rgba(0,0,0,0.35);">📷</div>`,
      });
      const marker = L.marker([cam.lat, cam.lng], { icon });
      const title = lang === 'en' ? cam.locationEn : cam.locationTc;
      marker.bindPopup(`
        <div style="padding:10px 12px;">
          <div style="font-size:11px;font-weight:700;color:#d97706;margin-bottom:3px;">偵速攝影機 Speed Camera #${escapeHtml(cam.id)}</div>
          <div style="font-weight:700;font-size:12.5px;color:#0f172a;margin-bottom:4px;">${escapeHtml(title)}</div>
          <div style="font-size:11px;color:#475569;">方向：${escapeHtml(lang === 'en' ? cam.directionEn : cam.directionTc)}</div>
        </div>
      `);
      marker.addTo(group);
    }
  }, [speedCameras, showCameraLayer, lang]);

  // Release follow-me on manual map drag, and allow desktop pin-drop when pickLocationMode is active
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const handleDrag = () => onUserMapDrag();
    const handleClick = (e: L.LeafletMouseEvent) => {
      if (pickLocationMode) {
        onPickManualLocation(e.latlng.lat, e.latlng.lng);
      }
    };

    map.on('dragstart', handleDrag);
    map.on('click', handleClick);
    const el = map.getContainer();
    el.style.cursor = pickLocationMode ? 'crosshair' : '';

    return () => {
      map.off('dragstart', handleDrag);
      map.off('click', handleClick);
      el.style.cursor = '';
    };
  }, [onUserMapDrag, pickLocationMode, onPickManualLocation]);

  // Render real-time walking footpath from user position to target bus stop / MTR station / boarding stop
  useEffect(() => {
    const group = walkLayerRef.current;
    if (!group) return;
    group.clearLayers();
    if (!walkRoute || walkRoute.coordinates.length < 2) return;

    // High-contrast dark casing for yellow dotted pedestrian walkway over HK LandsD street map
    L.polyline(walkRoute.coordinates, {
      color: '#0f172a',
      weight: 9,
      opacity: 0.88,
      lineCap: 'round',
      lineJoin: 'round',
    }).addTo(group);

    // Animated Pokeguide-style yellow dotted pedestrian walkway
    L.polyline(walkRoute.coordinates, {
      color: '#facc15',
      weight: 5,
      opacity: 1,
      dashArray: '2 10',
      className: 'hk-route-flow',
      lineCap: 'round',
      lineJoin: 'round',
    }).addTo(group);

    // Signalized Traffic-Light / Zebra Crossing pins along pedestrian walkway
    for (const cr of walkRoute.crossings ?? []) {
      const crIcon = L.divIcon({
        className: '',
        iconSize: [22, 22],
        iconAnchor: [11, 11],
        html: `<div style="width:22px;height:22px;border-radius:9999px;background:#0f172a;border:2px solid #facc15;display:flex;align-items:center;justify-content:center;font-size:11px;box-shadow:0 3px 8px rgba(0,0,0,0.45);">🚦</div>`,
      });
      L.marker([cr.lat, cr.lng], { icon: crIcon, zIndexOffset: 1170 })
        .bindTooltip(
          `<div style="font-size:11.5px;font-weight:800;">🚦 ${
            lang === 'en' ? 'Traffic Light Crossing' : '交通燈行人過路處'
          }${cr.roadName ? ` · ${escapeHtml(cr.roadName)}` : ''}${cr.audibleSignal ? ' 🔊' : ''}</div>`,
          { direction: 'top', offset: [0, -10] },
        )
        .addTo(group);
    }

    // Midpoint walking badge showing distance & walk minutes
    const midPt = walkRoute.coordinates[Math.floor(walkRoute.coordinates.length / 2)];
    if (midPt) {
      const distTxt = formatDistance(walkRoute.distanceMeters, lang);
      const minTxt = lang === 'en' ? `${walkRoute.durationMinutes} min walk` : `步行約 ${walkRoute.durationMinutes} 分`;
      const pill = L.divIcon({
        className: '',
        iconSize: [120, 26],
        iconAnchor: [60, 13],
        html: `
          <div style="
            display:inline-flex;align-items:center;gap:4px;
            background:#0369a1;color:#ffffff;
            border:2px solid #ffffff;border-radius:9999px;
            padding:2px 9px;font-size:11px;font-weight:800;white-space:nowrap;
            box-shadow:0 4px 14px rgba(3,105,161,0.45);
          ">
            <span>🚶</span>
            <span>${escapeHtml(distTxt)} · ${escapeHtml(minTxt)}</span>
          </div>
        `,
      });
      L.marker(midPt, { icon: pill, zIndexOffset: 1180, interactive: false }).addTo(group);
    }
  }, [walkRoute, lang]);

  // Render real-time user GPS / Wi-Fi / Mobile Data position + rotating live compass direction cone!
  useEffect(() => {
    const group = userLayerRef.current;
    const map = mapRef.current;
    if (!group || !map) return;

    if (!userPosition) {
      group.clearLayers();
      userMarkerRef.current = null;
      userAccuracyCircleRef.current = null;
      return;
    }

    const radius = Math.min(Math.max(userPosition.accuracyMeters || 25, 12), 450);
    const isMoving = (userPosition.speedMps ?? 0) > 0.4;

    if (userAccuracyCircleRef.current) {
      userAccuracyCircleRef.current.setLatLng([userPosition.lat, userPosition.lng]);
      userAccuracyCircleRef.current.setRadius(radius);
    } else {
      userAccuracyCircleRef.current = L.circle([userPosition.lat, userPosition.lng], {
        radius,
        color: '#0284c7',
        fillColor: '#38bdf8',
        fillOpacity: 0.14,
        weight: 1.5,
        dashArray: userPosition.locationSource === 'gps' ? undefined : '4 4',
      }).addTo(group);
    }

    const hasHeading = userPosition.headingDeg !== null && Number.isFinite(userPosition.headingDeg);

    if (userMarkerRef.current) {
      userMarkerRef.current.setLatLng([userPosition.lat, userPosition.lng]);
      const el = userMarkerRef.current.getElement();
      const rotor = el?.querySelector('[data-hk-compass-rotor]') as HTMLElement | null;
      if (rotor) {
        rotor.style.opacity = hasHeading ? '1' : '0';
        if (hasHeading) rotor.style.transform = `rotate(${userPosition.headingDeg}deg)`;
      } else {
        const icon = L.divIcon({
          className: '',
          iconSize: [104, 104],
          iconAnchor: [52, 52],
          html: create2DHumanWithCompassHtml(userPosition.headingDeg, lang, isMoving),
        });
        userMarkerRef.current.setIcon(icon);
      }
    } else {
      const icon = L.divIcon({
        className: '',
        iconSize: [104, 104],
        iconAnchor: [52, 52],
        html: create2DHumanWithCompassHtml(userPosition.headingDeg, lang, isMoving),
      });
      userMarkerRef.current = L.marker([userPosition.lat, userPosition.lng], {
        icon,
        zIndexOffset: 1250,
        interactive: false,
      }).addTo(group);
    }

    if (followMe) {
      map.panTo([userPosition.lat, userPosition.lng], { animate: true, duration: 0.45 });
    }
  }, [userPosition, followMe, lang]);

  // Pan map when explicit focusPoint changes
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !focusPoint) return;
    map.flyTo([focusPoint.lat, focusPoint.lng], focusPoint.zoom ?? Math.max(map.getZoom(), 15), {
      duration: 0.65,
    });
  }, [focusPoint]);

  return (
    <div className="relative h-full w-full">
      <div
        ref={containerRef}
        className="h-full w-full z-0"
        aria-label="Hong Kong Real-Time Transit Map"
      />
      {!isDesktop && (
        <div
          style={{
            top:
              uiMode === 'touch'
                ? 'calc(var(--mobile-subbar-top) + 4px)'
                : 'var(--mobile-subbar-top)',
            left: 'max(12px, env(safe-area-inset-left, 0px))',
          }}
          className="fixed z-[855] flex flex-col rounded-xl bg-white/95 dark:bg-slate-900/95 backdrop-blur-md shadow-lg border border-slate-200/80 dark:border-slate-700 overflow-hidden"
        >
          <button
            type="button"
            onClick={() => mapRef.current?.zoomIn()}
            className="w-10 h-10 flex items-center justify-center text-slate-800 dark:text-white active:bg-slate-200 dark:active:bg-slate-800 border-b border-slate-200/80 dark:border-slate-700 cursor-pointer touch-manipulation"
            aria-label="Zoom in"
          >
            <Plus className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => mapRef.current?.zoomOut()}
            className="w-10 h-10 flex items-center justify-center text-slate-800 dark:text-white active:bg-slate-200 dark:active:bg-slate-800 cursor-pointer touch-manipulation"
            aria-label="Zoom out"
          >
            <Minus className="w-4 h-4" />
          </button>
        </div>
      )}
    </div>
  );
}

export const TransitMap = memo(TransitMapInner);
