import { memo, useCallback, useEffect, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import { Box, Compass, Loader2, Minus, Pause, Play, Plus, RotateCw, Layers } from 'lucide-react';

// Serve MapLibre v6 ESM worker from /maplibre-gl-worker.js with guaranteed JS MIME type
maplibregl.setWorkerUrl('/maplibre-gl-worker.js');

const POSITRON_STYLE_URL = 'https://tiles.openfreemap.org/styles/positron';

// Kick off Positron style JSON fetch immediately when the 3D chunk loads so it resolves in parallel with React mount
let cachedPositronStylePromise: Promise<maplibregl.StyleSpecification> | null =
  typeof window !== 'undefined'
    ? fetch(POSITRON_STYLE_URL)
        .then((r) => {
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          return r.json() as Promise<maplibregl.StyleSpecification>;
        })
        .catch((err) => {
          cachedPositronStylePromise = null;
          throw err;
        })
    : null;

function fetchRawPositronStyle(): Promise<maplibregl.StyleSpecification> {
  if (!cachedPositronStylePromise) {
    cachedPositronStylePromise = fetch(POSITRON_STYLE_URL)
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json() as Promise<maplibregl.StyleSpecification>;
      })
      .catch((err) => {
        cachedPositronStylePromise = null;
        throw err;
      });
  }
  return cachedPositronStylePromise;
}

/**
 * Pre-transforms OpenFreeMap Positron JSON into our Dark/Light theme BEFORE passing to MapLibre,
 * avoiding a white map flash AND eliminating 70+ synchronous setPaintProperty shader recompilations on mobile!
 */
function buildThemedBaseStyle(
  raw: maplibregl.StyleSpecification,
  isDark: boolean,
): maplibregl.StyleSpecification {
  const cloned = JSON.parse(JSON.stringify(raw)) as maplibregl.StyleSpecification;
  for (const layer of cloned.layers ?? []) {
    if (
      layer.id === 'highway-shield-non-us' ||
      layer.id === 'highway-shield-us-interstate' ||
      layer.id === 'road_shield_us'
    ) {
      layer.layout = { ...(layer.layout ?? {}), visibility: 'none' } as typeof layer.layout;
      continue;
    }

    if (layer.id === 'building' && layer.type === 'fill') {
      layer.paint = { ...(layer.paint ?? {}), 'fill-opacity': isDark ? 0.03 : 0.04 };
      continue;
    }

    if (!isDark) continue;

    if (layer.id === 'background' && layer.type === 'background') {
      layer.paint = { ...(layer.paint ?? {}), 'background-color': '#080e1a' };
    } else if (layer.id.includes('water') && layer.type === 'fill') {
      layer.paint = { ...(layer.paint ?? {}), 'fill-color': '#0b1b33' };
    } else if (
      (layer.id.includes('landuse') || layer.id.includes('landcover') || layer.id.includes('park')) &&
      layer.type === 'fill'
    ) {
      layer.paint = { ...(layer.paint ?? {}), 'fill-color': '#0d1726' };
    } else if (
      layer.type === 'line' &&
      (layer.id.includes('road') ||
        layer.id.includes('highway') ||
        layer.id.includes('bridge') ||
        layer.id.includes('tunnel') ||
        layer.id.includes('rail'))
    ) {
      const lineColor = layer.id.includes('tunnel')
        ? '#334155'
        : layer.id.includes('rail')
          ? layer.id.includes('dash')
            ? '#334155'
            : '#1e293b'
          : '#1e293b';
      layer.paint = { ...(layer.paint ?? {}), 'line-color': lineColor };
    } else if (layer.type === 'symbol' && !layer.id.includes('shield')) {
      layer.paint = {
        ...(layer.paint ?? {}),
        'text-color': '#cbd5e1',
        'text-halo-color': '#080e1a',
      };
    }
  }
  return cloned;
}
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
import {
  createPillarPolygon,
  polylineToRibbonPolygon,
  samplePolylineAtRatio,
} from '../utils/geometry3d';
import { haversineMeters, smoothAngleDeg } from '../utils/geo';
import { buildPolylineSampler, buildVehicleModel, metersPerPixel } from '../utils/vehicleModel3d';
import { createVehicleSideSvg } from './VehicleSideIcon';
import {
  create3DHumanAvatarHtml,
  createGroundCompassConeHtml,
} from '../utils/userAvatarMarker';

interface TransitMap3DProps {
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

const EMPTY_FC: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };

const VEHICLE_TAG_DOT: Record<TrafficLevel, string> = {
  smooth: '#22c55e',
  moderate: '#f59e0b',
  congested: '#ef4444',
};

type BuildingStyleMode = 'outline' | 'blueprint';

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

function createRouteShieldImage(
  fill: string,
  border: string,
  outerStroke: string,
): { width: number; height: number; data: Uint8ClampedArray } {
  const w = 64;
  const h = 36;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
  }
  const drawRoundRect = (x: number, y: number, rw: number, rh: number, r: number) => {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + rw - r, y);
    ctx.quadraticCurveTo(x + rw, y, x + rw, y + r);
    ctx.lineTo(x + rw, y + rh - r);
    ctx.quadraticCurveTo(x + rw, y + rh, x + rw - r, y + rh);
    ctx.lineTo(x + r, y + rh);
    ctx.quadraticCurveTo(x, y + rh, x, y + rh - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  };
  drawRoundRect(1, 1, w - 2, h - 2, 10);
  ctx.fillStyle = outerStroke;
  ctx.fill();
  drawRoundRect(3, 3, w - 6, h - 6, 8);
  ctx.fillStyle = border;
  ctx.fill();
  drawRoundRect(6, 6, w - 12, h - 12, 6);
  ctx.fillStyle = fill;
  ctx.fill();
  return { width: w, height: h, data: ctx.getImageData(0, 0, w, h).data };
}

const HK_TRUNK_ROUTES = ['1', '2', '3', '4', '5', '7', '8', '9', '10'];

function buildHighwayShieldTextExpr(lang: Language): maplibregl.ExpressionSpecification {
  const trunkLabel: maplibregl.ExpressionSpecification =
    lang === 'en'
      ? ['concat', 'Route ', ['to-string', ['get', 'ref']]]
      : lang === 'zh-CN'
        ? ['concat', ['to-string', ['get', 'ref']], '号干线']
        : ['concat', ['to-string', ['get', 'ref']], '號幹線'];

  return [
    'match',
    ['to-string', ['get', 'ref']],
    HK_TRUNK_ROUTES,
    trunkLabel,
    ['to-string', ['get', 'ref']],
  ];
}

function buildTrailShieldTextExpr(lang: Language): maplibregl.ExpressionSpecification {
  return [
    'match',
    ['to-string', ['get', 'ref']],
    'W',
    lang === 'en' ? 'Wilson Tr.' : lang === 'zh-CN' ? '卫奕信径' : '衛奕信徑',
    'M',
    lang === 'en' ? 'MacLehose' : lang === 'zh-CN' ? '麦理浩径' : '麥理浩徑',
    'H',
    lang === 'en' ? 'HK Trail' : lang === 'zh-CN' ? '港岛径' : '港島徑',
    'L',
    lang === 'en' ? 'Lantau Tr.' : lang === 'zh-CN' ? '凤凰径' : '鳳凰徑',
    ['concat', lang === 'en' ? 'Trail ' : '步道 ', ['to-string', ['get', 'ref']]],
  ];
}

function TransitMap3DInner({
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
}: TransitMap3DProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const [styleLoaded, setStyleLoaded] = useState(false);
  const [tilesReady, setTilesReady] = useState(false);

  // 3D Immersive UI controls (mobile starts at 54° pitch to avoid >60° horizon tile explosion!)
  const [buildingStyle, setBuildingStyle] = useState<BuildingStyleMode>('outline');
  const [pitchPreset, setPitchPreset] = useState<62 | 54 | 45 | 0>(() =>
    typeof window !== 'undefined' && window.innerWidth < 1024 ? 54 : 62,
  );
  const [isTouring, setIsTouring] = useState(false);
  const [tourProgress, setTourProgress] = useState(0); // 0..1
  const [tourSpeed, setTourSpeed] = useState<1 | 2>(1);

  const stopMarkersRef = useRef<maplibregl.Marker[]>([]);
  const vehicleMarkersRef = useRef<{ marker: maplibregl.Marker; vehicle: LiveRouteVehicle }[]>([]);
  const userConeMarkerRef = useRef<maplibregl.Marker | null>(null);
  const userMarkerRef = useRef<maplibregl.Marker | null>(null);
  const userAvatarKeyRef = useRef<string>('');
  const lastFollowCameraRef = useRef<{ lat: number; lng: number; heading: number | null; ts: number } | null>(null);
  const cameraMarkersRef = useRef<maplibregl.Marker[]>([]);
  const popupRef = useRef<maplibregl.Popup | null>(null);
  const tourBearingRef = useRef<number | null>(null);

  // Keep latest callbacks in refs so map event handlers never go stale
  const pickModeRef = useRef(pickLocationMode);
  pickModeRef.current = pickLocationMode;
  const onPickRef = useRef(onPickManualLocation);
  onPickRef.current = onPickManualLocation;
  const onDragRef = useRef(onUserMapDrag);
  onDragRef.current = onUserMapDrag;
  const onSelectMtrRef = useRef(onSelectMtrStation);
  onSelectMtrRef.current = onSelectMtrStation;
  const onNavigateExitRef = useRef(onNavigateMtrExit);
  onNavigateExitRef.current = onNavigateMtrExit;
  const mtrNetworkRef = useRef(mtrNetwork);
  mtrNetworkRef.current = mtrNetwork;
  const langRef = useRef(lang);
  langRef.current = lang;
  const darkModeRef = useRef(darkMode);
  darkModeRef.current = darkMode;
  const buildingStyleRef = useRef(buildingStyle);
  buildingStyleRef.current = buildingStyle;

  // Apply architectural 3D outline buildings + custom vector data layers after style loads
  const setupCustomLayers = useCallback(
    (map: maplibregl.Map, isDark: boolean, bStyle: BuildingStyleMode, preThemed = false) => {
      const style = map.getStyle();
      if (!style) return;
      const isMobile = typeof window !== 'undefined' && window.innerWidth < 1024;

      // Fallback runtime restyle only if raw style URL fallback was used instead of preThemed JSON
      if (!preThemed && isDark) {
        for (const layer of style.layers ?? []) {
          if (layer.id === 'background' && layer.type === 'background') {
            map.setPaintProperty(layer.id, 'background-color', '#080e1a');
          } else if (layer.id.includes('water') && layer.type === 'fill') {
            map.setPaintProperty(layer.id, 'fill-color', '#0b1b33');
          } else if (
            (layer.id.includes('landuse') || layer.id.includes('landcover') || layer.id.includes('park')) &&
            layer.type === 'fill'
          ) {
            map.setPaintProperty(layer.id, 'fill-color', '#0d1726');
          } else if (
            layer.type === 'line' &&
            (layer.id.includes('road') ||
              layer.id.includes('highway') ||
              layer.id.includes('bridge') ||
              layer.id.includes('tunnel') ||
              layer.id.includes('rail'))
          ) {
            if (layer.id.includes('tunnel')) {
              map.setPaintProperty(layer.id, 'line-color', '#334155');
            } else if (layer.id.includes('rail')) {
              map.setPaintProperty(
                layer.id,
                'line-color',
                layer.id.includes('dash') ? '#334155' : '#1e293b',
              );
            } else {
              map.setPaintProperty(layer.id, 'line-color', '#1e293b');
            }
          } else if (layer.type === 'symbol' && !layer.id.includes('shield')) {
            try {
              map.setPaintProperty(layer.id, 'text-color', '#cbd5e1');
              map.setPaintProperty(layer.id, 'text-halo-color', '#080e1a');
            } catch {
              // ignore non-text symbol layers
            }
          }
        }
      }

      // Register crisp retina 9-slice stretchable Hong Kong Highway & Trail Shields (replaces faint white squares!)
      const shieldDefs: Array<{ id: string; fill: string; border: string; outer: string }> = [
        // Authentic Hong Kong Strategic Trunk Route sign: Expressway Green + Golden-Yellow Rim
        { id: 'hk-trunk-shield', fill: '#047857', border: '#facc15', outer: '#022c22' },
        // Secondary / cross-border highway refs (e.g., G4, S3, G107)
        {
          id: 'hk-road-shield',
          fill: isDark ? '#1e293b' : '#334155',
          border: '#38bdf8',
          outer: '#0f172a',
        },
        // Hiking trails (Wilson Trail W, MacLehose M, HK Trail H, Lantau L)
        { id: 'hk-trail-shield', fill: '#14532d', border: '#4ade80', outer: '#052e16' },
        // Authentic Hong Kong MTR Station Exit Signage: MTR Deep Exit Green + Bright Gold-Yellow Rim
        { id: 'hk-mtr-exit-shield', fill: '#065f46', border: '#fde047', outer: '#022c22' },
        { id: 'hk-mtr-exit-shield-focus', fill: '#047857', border: '#fef08a', outer: '#022c22' },
      ];
      for (const def of shieldDefs) {
        if (map.hasImage(def.id)) map.removeImage(def.id);
        map.addImage(def.id, createRouteShieldImage(def.fill, def.border, def.outer), {
          pixelRatio: 2,
          stretchX: [[16, 48]],
          stretchY: [[12, 24]],
          content: [12, 8, 52, 28],
        });
      }

      // Hide Positron's low-contrast white square shield layer and replace with legible HK route badges
      for (const rawShieldId of ['highway-shield-non-us', 'highway-shield-us-interstate', 'road_shield_us']) {
        if (map.getLayer(rawShieldId)) {
          map.setLayoutProperty(rawShieldId, 'visibility', 'none');
        }
      }
      for (const customShieldId of ['hk-highway-route-shields', 'hk-trail-shields']) {
        if (map.getLayer(customShieldId)) map.removeLayer(customShieldId);
      }

      if (map.getSource('openmaptiles')) {
        const beforeShieldAnchor = map.getLayer('highway-shield-non-us') ? 'highway-shield-non-us' : undefined;
        map.addLayer(
          {
            id: 'hk-highway-route-shields',
            type: 'symbol',
            source: 'openmaptiles',
            'source-layer': 'transportation_name',
            minzoom: 10,
            filter: [
              'all',
              ['has', 'ref'],
              ['<=', ['get', 'ref_length'], 6],
              ['match', ['geometry-type'], ['LineString', 'MultiLineString'], true, false],
              ['match', ['get', 'class'], ['motorway', 'trunk', 'primary', 'secondary', 'tertiary'], true, false],
            ],
            layout: {
              'symbol-placement': ['step', ['zoom'], 'point', 11, 'line'],
              'symbol-spacing': 280,
              'icon-image': [
                'match',
                ['to-string', ['get', 'ref']],
                HK_TRUNK_ROUTES,
                'hk-trunk-shield',
                'hk-road-shield',
              ],
              'icon-text-fit': 'both',
              'icon-text-fit-padding': [1.5, 4, 1.5, 4],
              'icon-rotation-alignment': 'viewport',
              'text-field': buildHighwayShieldTextExpr(langRef.current),
              'text-font': ['Noto Sans Bold'],
              'text-size': ['interpolate', ['linear'], ['zoom'], 10, 10, 14, 11.5],
              'text-rotation-alignment': 'viewport',
              'text-padding': 4,
            },
            paint: {
              'text-color': '#ffffff',
              'text-halo-color': '#022c22',
              'text-halo-width': 0.6,
            },
          },
          beforeShieldAnchor,
        );

        map.addLayer(
          {
            id: 'hk-trail-shields',
            type: 'symbol',
            source: 'openmaptiles',
            'source-layer': 'transportation_name',
            minzoom: 13.5,
            filter: [
              'all',
              ['has', 'ref'],
              ['<=', ['get', 'ref_length'], 4],
              ['match', ['geometry-type'], ['LineString', 'MultiLineString'], true, false],
              ['match', ['get', 'class'], ['path', 'track'], true, false],
            ],
            layout: {
              'symbol-placement': 'line',
              'symbol-spacing': 360,
              'icon-image': 'hk-trail-shield',
              'icon-text-fit': 'both',
              'icon-text-fit-padding': [1, 3.5, 1, 3.5],
              'icon-rotation-alignment': 'viewport',
              'text-field': buildTrailShieldTextExpr(langRef.current),
              'text-font': ['Noto Sans Bold'],
              'text-size': 9.5,
              'text-rotation-alignment': 'viewport',
              'text-padding': 4,
            },
            paint: {
              'text-color': '#ecfdf5',
              'text-halo-color': '#052e16',
              'text-halo-width': 0.5,
            },
          },
          beforeShieldAnchor,
        );
      }

      // Hide flat opaque 2D building fill so our 3D Outline Buildings shine cleanly
      if (map.getLayer('building')) {
        map.setPaintProperty('building', 'fill-opacity', isDark ? 0.03 : 0.04);
      }

      const firstLabelId = style.layers?.find((l: maplibregl.LayerSpecification) => l.type === 'symbol')?.id;

      const outlineColor = isDark ? '#38bdf8' : '#0284c7';
      const roofRimColor = isDark ? '#7dd3fc' : '#0369a1';
      const ghostOpacity = bStyle === 'outline' ? (isDark ? 0.14 : 0.11) : isDark ? 0.34 : 0.26;
      const outlineOpacity = bStyle === 'outline' ? (isDark ? 0.85 : 0.72) : isDark ? 0.55 : 0.45;

      // Remove previous custom building layers if switching style
      for (const lid of [
        'hk-bldg-footprint-outline',
        'hk-bldg-wireframe-body',
        'hk-bldg-mid-contour',
        'hk-bldg-roof-rim',
      ]) {
        if (map.getLayer(lid)) map.removeLayer(lid);
      }

      if (map.getSource('openmaptiles')) {
        // 1. Crisp Architectural Footprint Outline (ground base wireframe)
        map.addLayer(
          {
            id: 'hk-bldg-footprint-outline',
            type: 'line',
            source: 'openmaptiles',
            'source-layer': 'building',
            minzoom: isMobile ? 13.5 : 13,
            paint: {
              'line-color': outlineColor,
              'line-opacity': ['interpolate', ['linear'], ['zoom'], isMobile ? 13.5 : 13, 0.22, 15, outlineOpacity],
              'line-width': ['interpolate', ['linear'], ['zoom'], isMobile ? 13.5 : 13, 0.6, 16, isMobile ? 1.15 : 1.35],
            },
          },
          firstLabelId,
        );

        // 2. Ultra-Translucent Wireframe Ghost Volume (mobile LOD filters tiny <10m fragments at city zoom)
        map.addLayer(
          {
            id: 'hk-bldg-wireframe-body',
            type: 'fill-extrusion',
            source: 'openmaptiles',
            'source-layer': 'building',
            minzoom: isMobile ? 13.6 : 13,
            filter: isMobile
              ? [
                  'all',
                  ['!=', ['get', 'hide_3d'], true],
                  ['>=', ['coalesce', ['get', 'render_height'], 18], 10],
                ]
              : ['!=', ['get', 'hide_3d'], true],
            paint: {
              'fill-extrusion-color': isDark
                ? [
                    'interpolate',
                    ['linear'],
                    ['coalesce', ['get', 'render_height'], 18],
                    0,
                    '#0f172a',
                    60,
                    '#0c4a6e',
                    180,
                    '#0284c7',
                  ]
                : [
                    'interpolate',
                    ['linear'],
                    ['coalesce', ['get', 'render_height'], 18],
                    0,
                    '#cbd5e1',
                    60,
                    '#93c5fd',
                    180,
                    '#38bdf8',
                  ],
              'fill-extrusion-height': ['coalesce', ['get', 'render_height'], 18],
              'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0],
              'fill-extrusion-opacity': [
                'interpolate',
                ['linear'],
                ['zoom'],
                isMobile ? 13.6 : 13,
                0.04,
                14.4,
                ghostOpacity,
              ],
              'fill-extrusion-vertical-gradient': !isMobile,
            },
          },
          firstLabelId,
        );

        // 3. Mid-height Architectural Contour Band on tall HK skyscrapers (>55m) — desktop GPU detail pass
        if (!isMobile) {
          map.addLayer(
            {
              id: 'hk-bldg-mid-contour',
              type: 'fill-extrusion',
              source: 'openmaptiles',
              'source-layer': 'building',
              minzoom: 14,
              filter: ['all', ['!=', ['get', 'hide_3d'], true], ['>', ['coalesce', ['get', 'render_height'], 0], 55]],
              paint: {
                'fill-extrusion-color': outlineColor,
                'fill-extrusion-base': ['-', ['*', ['coalesce', ['get', 'render_height'], 60], 0.5], 0.7],
                'fill-extrusion-height': ['*', ['coalesce', ['get', 'render_height'], 60], 0.5],
                'fill-extrusion-opacity': isDark ? 0.52 : 0.35,
              },
            },
            firstLabelId,
          );
        }

        // 4. Crisp 3D Rooftop Outline Rim Cap (gives unmistakable 3D architectural outline silhouette!)
        map.addLayer(
          {
            id: 'hk-bldg-roof-rim',
            type: 'fill-extrusion',
            source: 'openmaptiles',
            'source-layer': 'building',
            minzoom: isMobile ? 14.1 : 13.5,
            filter: isMobile
              ? [
                  'all',
                  ['!=', ['get', 'hide_3d'], true],
                  ['>=', ['coalesce', ['get', 'render_height'], 18], 14],
                ]
              : ['!=', ['get', 'hide_3d'], true],
            paint: {
              'fill-extrusion-color': roofRimColor,
              'fill-extrusion-base': [
                'max',
                ['coalesce', ['get', 'render_min_height'], 0],
                ['-', ['coalesce', ['get', 'render_height'], 18], 1.5],
              ],
              'fill-extrusion-height': ['coalesce', ['get', 'render_height'], 18],
              'fill-extrusion-opacity': [
                'interpolate',
                ['linear'],
                ['zoom'],
                isMobile ? 14.1 : 13.5,
                0.22,
                14.8,
                0.88,
              ],
            },
          },
          firstLabelId,
        );
      }

      // Add GeoJSON sources for our transit, immersive 3D route, stop beacons, traffic, and walking path
      const addSourceSafe = (id: string) => {
        if (!map.getSource(id)) {
          map.addSource(id, { type: 'geojson', data: EMPTY_FC });
        }
      };

      addSourceSafe('mtr-network-lines');
      addSourceSafe('mtr-network-stations');
      addSourceSafe('mtr-network-exit-links');
      addSourceSafe('mtr-network-exits');
      addSourceSafe('traffic-detectors');
      addSourceSafe('route-ground-lines');
      addSourceSafe('route-3d-ribbons');
      addSourceSafe('route-3d-pillars');
      addSourceSafe('walk-route-line');
      addSourceSafe('walk-3d-ribbon');
      addSourceSafe('walk-crossings');
      addSourceSafe('live-vehicles-3d');
      addSourceSafe('live-vehicles-shadow');

      // MTR Network Background Overlay (with parallel track line-offset so Green KTL, Red TWL, Teal AEL & Orange TCL never hide each other!)
      if (!map.getLayer('mtr-net-lines-layer')) {
        map.addLayer({
          id: 'mtr-net-lines-layer',
          type: 'line',
          source: 'mtr-network-lines',
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: {
            'line-color': ['get', 'color'],
            'line-width': ['get', 'width'],
            'line-opacity': ['get', 'opacity'],
            'line-offset': ['coalesce', ['get', 'offset'], 0],
          },
        });
      }

      if (!map.getLayer('mtr-net-stations-layer')) {
        map.addLayer({
          id: 'mtr-net-stations-layer',
          type: 'circle',
          source: 'mtr-network-stations',
          paint: {
            'circle-radius': ['get', 'radius'],
            'circle-color': ['get', 'color'],
            'circle-opacity': ['get', 'opacity'],
            'circle-stroke-width': 1.5,
            'circle-stroke-color': isDark ? '#0f172a' : '#ffffff',
          },
        });
      }

      if (!map.getLayer('mtr-net-station-labels-layer')) {
        map.addLayer({
          id: 'mtr-net-station-labels-layer',
          type: 'symbol',
          source: 'mtr-network-stations',
          minzoom: 12.6,
          layout: {
            'text-field': ['get', 'label'],
            'text-font': ['Noto Sans Bold'],
            'text-size': ['interpolate', ['linear'], ['zoom'], 12.6, 10, 15, 11.5],
            'text-variable-anchor': ['top', 'bottom', 'left', 'right'],
            'text-radial-offset': 0.68,
            'text-padding': 3,
          },
          paint: {
            'text-color': isDark ? '#e2e8f0' : '#0f172a',
            'text-halo-color': isDark ? '#080e1a' : '#ffffff',
            'text-halo-width': 1.5,
            'text-opacity': ['coalesce', ['get', 'labelOpacity'], 0.9],
          },
        });
      }

      // Strategic / Major Roads Traffic Detectors
      if (!map.getLayer('traffic-detectors-layer')) {
        map.addLayer({
          id: 'traffic-detectors-layer',
          type: 'circle',
          source: 'traffic-detectors',
          paint: {
            'circle-radius': ['get', 'radius'],
            'circle-color': ['get', 'color'],
            'circle-opacity': 0.92,
            'circle-stroke-width': 1.5,
            'circle-stroke-color': '#ffffff',
          },
        });
      }

      // IMMERSIVE 3D ROUTE LAYER STACK:
      // A. Luminous ground ambient glow beneath the elevated 3D route
      if (!map.getLayer('route-glow-layer')) {
        map.addLayer({
          id: 'route-glow-layer',
          type: 'line',
          source: 'route-ground-lines',
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: {
            'line-color': ['get', 'glowColor'],
            'line-width': ['interpolate', ['linear'], ['zoom'], 11, 14, 16, 28],
            'line-blur': 12,
            'line-opacity': isDark ? 0.65 : 0.45,
          },
        });
      }

      // B. Crisp operator/journey street line underneath
      if (!map.getLayer('route-casing-layer')) {
        map.addLayer({
          id: 'route-casing-layer',
          type: 'line',
          source: 'route-ground-lines',
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: {
            'line-color': ['get', 'color'],
            'line-width': ['interpolate', ['linear'], ['zoom'], 11, 5, 16, 9],
            'line-opacity': 0.95,
          },
        });
      }

      // C. TRUE 3D FLOATING ELEVATED ROUTE RIBBON (fill-extrusion hovering above Hong Kong streets!)
      // C0. Soft ground shadows cast by the live 3D vehicles riding on the elevated ribbon
      if (!map.getLayer('live-vehicles-shadow-layer')) {
        map.addLayer({
          id: 'live-vehicles-shadow-layer',
          type: 'fill',
          source: 'live-vehicles-shadow',
          paint: {
            'fill-color': '#000000',
            'fill-opacity': isDark ? 0.42 : 0.2,
            'fill-antialias': true,
          },
        });
      }

      if (!map.getLayer('route-3d-ribbon-layer')) {
        map.addLayer({
          id: 'route-3d-ribbon-layer',
          type: 'fill-extrusion',
          source: 'route-3d-ribbons',
          paint: {
            'fill-extrusion-color': ['get', 'color'],
            'fill-extrusion-base': ['get', 'base'],
            'fill-extrusion-height': ['get', 'height'],
            'fill-extrusion-opacity': 0.92,
            'fill-extrusion-vertical-gradient': true,
          },
        });
      }

      // D. TRUE 3D VERTICAL STOP BEACON PILLARS (rising from every bus stop / MTR station!)
      if (!map.getLayer('route-3d-pillars-layer')) {
        map.addLayer({
          id: 'route-3d-pillars-layer',
          type: 'fill-extrusion',
          source: 'route-3d-pillars',
          paint: {
            'fill-extrusion-color': ['get', 'color'],
            'fill-extrusion-base': 0,
            'fill-extrusion-height': ['get', 'height'],
            'fill-extrusion-opacity': 0.88,
            'fill-extrusion-vertical-gradient': true,
          },
        });
      }

      // D1. HONG KONG MTR STATION EXITS & LANDMARKS (Underground passage connectors + green/gold MTR Exit Landmark badges!)
      if (!map.getLayer('mtr-net-exit-links-layer')) {
        map.addLayer({
          id: 'mtr-net-exit-links-layer',
          type: 'line',
          source: 'mtr-network-exit-links',
          minzoom: 13.8,
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: {
            'line-color': ['case', ['boolean', ['get', 'focused'], false], '#34d399', '#10b981'],
            'line-width': ['case', ['boolean', ['get', 'focused'], false], 2.2, 1.3],
            'line-opacity': ['case', ['boolean', ['get', 'focused'], false], 0.78, 0.36],
            'line-dasharray': [1.4, 1.6],
          },
        });
      }

      if (!map.getLayer('mtr-net-exits-dot-layer')) {
        map.addLayer({
          id: 'mtr-net-exits-dot-layer',
          type: 'circle',
          source: 'mtr-network-exits',
          minzoom: 13.8,
          paint: {
            'circle-radius': ['case', ['boolean', ['get', 'focused'], false], 4.8, 3.6],
            'circle-color': '#059669',
            'circle-stroke-width': 1.6,
            'circle-stroke-color': '#fde047',
            'circle-opacity': ['step', ['zoom'], ['case', ['boolean', ['get', 'focused'], false], 0.95, 0], 14.1, 0.95],
            'circle-stroke-opacity': ['step', ['zoom'], ['case', ['boolean', ['get', 'focused'], false], 0.95, 0], 14.1, 0.95],
          },
        });
      }

      if (!map.getLayer('mtr-net-exits-layer')) {
        map.addLayer({
          id: 'mtr-net-exits-layer',
          type: 'symbol',
          source: 'mtr-network-exits',
          minzoom: 14.15,
          filter: ['!', ['boolean', ['get', 'focused'], false]],
          layout: {
            'symbol-sort-key': ['get', 'sortKey'],
            'icon-image': 'hk-mtr-exit-shield',
            'icon-text-fit': 'both',
            'icon-text-fit-padding': [2, 5.5, 2, 5.5],
            'icon-rotation-alignment': 'viewport',
            'icon-padding': 2,
            'text-field': ['step', ['zoom'], ['get', 'compactLabel'], 15.3, ['get', 'fullLabel']],
            'text-font': ['Noto Sans Bold'],
            'text-size': ['interpolate', ['linear'], ['zoom'], 14.15, 10, 16.5, 11.2],
            'text-max-width': 24,
            'text-variable-anchor': [
              'bottom',
              'top',
              'right',
              'left',
              'bottom-right',
              'bottom-left',
              'top-right',
              'top-left',
            ],
            'text-radial-offset': 0.55,
            'text-rotation-alignment': 'viewport',
            'text-padding': 2,
          },
          paint: {
            'text-color': '#fefce8',
            'text-halo-color': '#022c22',
            'text-halo-width': 0.7,
          },
        });
      }

      if (!map.getLayer('mtr-net-exits-focused-layer')) {
        map.addLayer({
          id: 'mtr-net-exits-focused-layer',
          type: 'symbol',
          source: 'mtr-network-exits',
          minzoom: 13.3,
          filter: ['boolean', ['get', 'focused'], false],
          layout: {
            'symbol-sort-key': ['get', 'sortKey'],
            'icon-image': 'hk-mtr-exit-shield-focus',
            'icon-text-fit': 'both',
            'icon-text-fit-padding': [2.5, 6, 2.5, 6],
            'icon-rotation-alignment': 'viewport',
            'icon-padding': 2,
            'text-field': ['step', ['zoom'], ['get', 'compactLabel'], 15.2, ['get', 'fullLabel']],
            'text-font': ['Noto Sans Bold'],
            'text-size': ['interpolate', ['linear'], ['zoom'], 13.3, 10.5, 16.5, 11.8],
            'text-max-width': 24,
            'text-variable-anchor': [
              'bottom',
              'top',
              'right',
              'left',
              'bottom-right',
              'bottom-left',
              'top-right',
              'top-left',
            ],
            'text-radial-offset': 0.6,
            'text-rotation-alignment': 'viewport',
            'text-padding': 2,
          },
          paint: {
            'text-color': '#ffffff',
            'text-halo-color': '#022c22',
            'text-halo-width': 0.85,
          },
        });
      }

      // D2. LIVE 3D VEHICLE MODELS (MTR trains / double-decker buses / minibuses riding ON the ribbon)
      if (!map.getLayer('live-vehicles-3d-layer')) {
        map.addLayer({
          id: 'live-vehicles-3d-layer',
          type: 'fill-extrusion',
          source: 'live-vehicles-3d',
          paint: {
            'fill-extrusion-color': ['get', 'color'],
            'fill-extrusion-base': ['get', 'base'],
            'fill-extrusion-height': ['get', 'height'],
            'fill-extrusion-opacity': 1,
            'fill-extrusion-vertical-gradient': true,
          },
        });
      }

      // E. 3D Elevated Pedestrian Walkway Guidance Path (Pokeguide-style Yellow Dotted Sidewalk Line + Traffic Light Crossings!)
      if (!map.getLayer('walk-glow-layer')) {
        map.addLayer({
          id: 'walk-glow-layer',
          type: 'line',
          source: 'walk-route-line',
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: {
            'line-color': '#facc15',
            'line-width': 15,
            'line-blur': 7,
            'line-opacity': 0.42,
          },
        });
      }
      if (!map.getLayer('walk-3d-ribbon-layer')) {
        map.addLayer({
          id: 'walk-3d-ribbon-layer',
          type: 'fill-extrusion',
          source: 'walk-3d-ribbon',
          paint: {
            'fill-extrusion-color': '#0f172a',
            'fill-extrusion-base': 1.0,
            'fill-extrusion-height': 2.8,
            'fill-extrusion-opacity': 0.78,
          },
        });
      }
      if (!map.getLayer('walk-dash-layer')) {
        map.addLayer({
          id: 'walk-dash-layer',
          type: 'line',
          source: 'walk-route-line',
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: {
            'line-color': '#fde047',
            'line-width': 5,
            'line-dasharray': [0.25, 1.65],
            'line-opacity': 1,
          },
        });
      }
      if (!map.getLayer('walk-crossings-layer')) {
        map.addLayer({
          id: 'walk-crossings-layer',
          type: 'circle',
          source: 'walk-crossings',
          paint: {
            'circle-radius': 6.5,
            'circle-color': '#f59e0b',
            'circle-stroke-width': 2,
            'circle-stroke-color': '#ffffff',
          },
        });
      }
    },
    [],
  );

  // Initialize MapLibre GL JS 3D WebGL Map ONCE (mobile GPU & frustum tuned; dark/light switches in-place!)
  useEffect(() => {
    if (!containerRef.current) return;
    let disposed = false;
    let activeMap: maplibregl.Map | null = null;
    let readyFallbackTimer: number | null = null;

    setStyleLoaded(false);
    setTilesReady(false);

    const isMobile = window.innerWidth < 1024;
    const cappedDpr = Math.min(window.devicePixelRatio || 1, 2);

    const bootMap = (initialStyle: maplibregl.StyleSpecification | string, preThemed: boolean) => {
      if (disposed || !containerRef.current) return;

      const map = new maplibregl.Map({
        container: containerRef.current,
        style: initialStyle,
        center: [114.1694, 22.302],
        zoom: isMobile ? 14.15 : 14.6,
        pitch: isMobile ? 54 : 62,
        bearing: -18,
        maxPitch: isMobile ? 65 : 75,
        minZoom: 10,
        maxZoom: 18.5,
        pixelRatio: cappedDpr,
        maxTileCacheSize: isMobile ? 45 : 120,
        fadeDuration: isMobile ? 100 : 220,
        refreshExpiredTiles: false,
        cancelPendingTileRequestsWhileZooming: true,
        dragPan: true,
        dragRotate: true,
        scrollZoom: true,
        doubleClickZoom: true,
        touchZoomRotate: true,
        touchPitch: true,
        cooperativeGestures: false,
        attributionControl: false,
      });

      if (!isMobile) {
        map.addControl(
          new maplibregl.NavigationControl({ visualizePitch: true, showCompass: true }),
          'bottom-right',
        );
      }
      map.addControl(
        new maplibregl.AttributionControl({
          compact: true,
          customAttribution: '3D Outline: OpenFreeMap / OSM · Transit: DATA.GOV.HK',
        }),
        'bottom-right',
      );

      let usedPreTheme = preThemed;
      map.on('style.load', () => {
        if (disposed) return;
        setupCustomLayers(map, darkModeRef.current, buildingStyleRef.current, usedPreTheme);
        usedPreTheme = true;
        setStyleLoaded(true);
      });

      const markReady = () => {
        if (!disposed) setTilesReady(true);
      };
      map.once('idle', markReady);
      readyFallbackTimer = window.setTimeout(markReady, 2200);

      map.on('dragstart', () => {
        onDragRef.current();
        setIsTouring(false);
      });

      map.on('click', (e: maplibregl.MapMouseEvent) => {
        if (pickModeRef.current) {
          onPickRef.current(e.lngLat.lat, e.lngLat.lng);
        }
      });

      const handleMtrClick = (e: maplibregl.MapLayerMouseEvent) => {
        const f = e.features?.[0];
        if (!f?.properties) return;
        const code = String(f.properties.code || '');
        const line = String(f.properties.primaryLine || '');
        if (code && line) onSelectMtrRef.current(code, line);
      };
      map.on('click', 'mtr-net-stations-layer', handleMtrClick);
      map.on('click', 'mtr-net-station-labels-layer', handleMtrClick);

      map.on('mouseenter', 'mtr-net-stations-layer', () => {
        map.getCanvas().style.cursor = 'pointer';
      });
      map.on('mouseleave', 'mtr-net-stations-layer', () => {
        map.getCanvas().style.cursor = pickModeRef.current ? 'crosshair' : '';
      });

      const openMtrExitPopupById = (exitId: string) => {
        const net = mtrNetworkRef.current;
        const exitObj = net?.exits?.find((ex) => ex.id === exitId);
        if (!exitObj) return false;

        const st = net?.stations.find((s) => s.code === exitObj.stationCode);
        const curLang = langRef.current;
        const stTitle = st ? pickLang(curLang, st.nameTc, st.nameSc, st.nameEn) : exitObj.stationCode;
        const lmTitle = pickLang(curLang, exitObj.landmarkTc, exitObj.landmarkSc, exitObj.landmarkEn);
        const exitBadge =
          curLang === 'en' ? `Exit ${exitObj.ref}` : `${exitObj.ref} 出口`;
        const accLabel = exitObj.accessible
          ? curLang === 'en'
            ? '♿ Barrier-Free Lift / Ramp'
            : '♿ 設有無障礙升降機 / 斜道'
          : '';

        const wrap = document.createElement('div');
        wrap.style.cssText = 'padding:10px 11px;font-family:inherit;color:#0f172a;min-width:210px;';
        wrap.innerHTML = `
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
            <span style="display:inline-flex;align-items:center;padding:2px 7px;border-radius:6px;background:#065f46;border:1.5px solid #facc15;color:#fefce8;font-size:11.5px;font-weight:900;">
              ${escapeHtml(exitBadge)}
            </span>
            <span style="font-size:12px;font-weight:800;color:#0f172a;">
              🚇 ${escapeHtml(stTitle)}${curLang === 'en' ? ' Station' : '站'}
            </span>
          </div>
          ${
            lmTitle
              ? `<div style="margin-top:6px;font-size:12.5px;font-weight:800;color:#065f46;line-height:1.35;">📍 ${escapeHtml(lmTitle)}</div>`
              : ''
          }
          ${
            exitObj.landmarkEn && curLang !== 'en'
              ? `<div style="margin-top:1px;font-size:10.5px;color:#64748b;line-height:1.25;">${escapeHtml(exitObj.landmarkEn)}</div>`
              : ''
          }
          ${
            accLabel
              ? `<div style="margin-top:5px;font-size:10.5px;font-weight:700;color:#0284c7;">${escapeHtml(accLabel)}</div>`
              : ''
          }
          <div style="margin-top:8px;display:flex;gap:6px;">
            <button type="button" data-exit-walk style="flex:1;padding:5px 8px;border-radius:8px;background:#0284c7;color:#ffffff;font-size:11px;font-weight:800;border:none;cursor:pointer;">
              🚶 ${curLang === 'en' ? 'Walk Here' : '步行至此出口'}
            </button>
            <button type="button" data-exit-ar style="flex:1;padding:5px 8px;border-radius:8px;background:#10b981;color:#022c22;font-size:11px;font-weight:900;border:none;cursor:pointer;">
              📷 ${curLang === 'en' ? 'AR Guide' : 'AR 實景'}
            </button>
          </div>
        `;
        wrap.querySelector('[data-exit-walk]')?.addEventListener('click', () => {
          popupRef.current?.remove();
          onNavigateExitRef.current?.(exitObj, false);
        });
        wrap.querySelector('[data-exit-ar]')?.addEventListener('click', () => {
          popupRef.current?.remove();
          onNavigateExitRef.current?.(exitObj, true);
        });

        popupRef.current?.remove();
        popupRef.current = new maplibregl.Popup({ closeButton: true, maxWidth: '268px', offset: 12 })
          .setLngLat([exitObj.lng, exitObj.lat])
          .setDOMContent(wrap)
          .addTo(map);
        return true;
      };

      const exitHitLayers = [
        'mtr-net-exits-focused-layer',
        'mtr-net-exits-layer',
        'mtr-net-exits-dot-layer',
      ];
      map.on('click', (e: maplibregl.MapMouseEvent) => {
        if (pickModeRef.current) return;
        const activeExitLayers = exitHitLayers.filter((id) => Boolean(map.getLayer(id)));
        if (activeExitLayers.length === 0) return;
        const hits = map.queryRenderedFeatures(
          [
            [e.point.x - 8, e.point.y - 8],
            [e.point.x + 8, e.point.y + 8],
          ],
          { layers: activeExitLayers },
        );
        const exitId = String(hits[0]?.properties?.id || '');
        if (exitId) {
          openMtrExitPopupById(exitId);
        }
      });

      for (const exitLayerId of exitHitLayers) {
        map.on('mouseenter', exitLayerId, () => {
          map.getCanvas().style.cursor = 'pointer';
        });
        map.on('mouseleave', exitLayerId, () => {
          map.getCanvas().style.cursor = pickModeRef.current ? 'crosshair' : '';
        });
      }

      map.on('click', 'traffic-detectors-layer', (e: maplibregl.MapLayerMouseEvent) => {
        const f = e.features?.[0];
        if (!f?.properties) return;
        const p = f.properties;
        popupRef.current?.remove();
        popupRef.current = new maplibregl.Popup({ closeButton: true, maxWidth: '240px' })
          .setLngLat(e.lngLat)
          .setHTML(
            `<div style="padding:8px 10px;font-family:inherit;color:#0f172a;">
              <div style="font-size:11px;font-weight:800;color:${escapeHtml(String(p.color))};">● ${escapeHtml(String(p.speed))} km/h</div>
              <div style="font-size:12px;font-weight:700;margin-top:2px;">${escapeHtml(String(p.road))}</div>
              <div style="font-size:10.5px;color:#64748b;margin-top:2px;">流量 ${escapeHtml(String(p.vol))} · 佔用率 ${escapeHtml(String(p.occ))}%</div>
            </div>`,
          )
          .addTo(map);
      });

      activeMap = map;
      mapRef.current = map;
    };

    fetchRawPositronStyle()
      .then((raw) => bootMap(buildThemedBaseStyle(raw, darkModeRef.current), true))
      .catch(() => bootMap(POSITRON_STYLE_URL, false));

    return () => {
      disposed = true;
      if (readyFallbackTimer !== null) window.clearTimeout(readyFallbackTimer);
      stopMarkersRef.current.forEach((m) => m.remove());
      stopMarkersRef.current = [];
      vehicleMarkersRef.current.forEach((v) => v.marker.remove());
      vehicleMarkersRef.current = [];
      cameraMarkersRef.current.forEach((m) => m.remove());
      cameraMarkersRef.current = [];
      userConeMarkerRef.current?.remove();
      userConeMarkerRef.current = null;
      userMarkerRef.current?.remove();
      userMarkerRef.current = null;
      userAvatarKeyRef.current = '';
      lastFollowCameraRef.current = null;
      popupRef.current?.remove();
      activeMap?.remove();
      mapRef.current = null;
    };
  }, [setupCustomLayers]);

  // Switch Dark ↔ Light style smoothly in-place WITHOUT destroying WebGL context or resetting camera!
  const appliedThemeRef = useRef(darkMode);
  useEffect(() => {
    if (appliedThemeRef.current === darkMode) return;
    appliedThemeRef.current = darkMode;
    const map = mapRef.current;
    if (!map) return;
    setStyleLoaded(false);
    void fetchRawPositronStyle()
      .then((raw) => {
        if (mapRef.current === map) {
          map.setStyle(buildThemedBaseStyle(raw, darkMode));
        }
      })
      .catch(() => undefined);
  }, [darkMode]);

  // Update building wireframe opacity dynamically when toggling Outline vs Blueprint Glass
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleLoaded) return;
    const ghostOpacity = buildingStyle === 'outline' ? (darkMode ? 0.14 : 0.11) : darkMode ? 0.36 : 0.28;
    const outlineOpacity = buildingStyle === 'outline' ? (darkMode ? 0.88 : 0.75) : darkMode ? 0.55 : 0.45;
    if (map.getLayer('hk-bldg-wireframe-body')) {
      map.setPaintProperty('hk-bldg-wireframe-body', 'fill-extrusion-opacity', [
        'interpolate',
        ['linear'],
        ['zoom'],
        13,
        0.04,
        14.2,
        ghostOpacity,
      ]);
    }
    if (map.getLayer('hk-bldg-footprint-outline')) {
      map.setPaintProperty('hk-bldg-footprint-outline', 'line-opacity', [
        'interpolate',
        ['linear'],
        ['zoom'],
        13,
        0.22,
        15,
        outlineOpacity,
      ]);
    }
  }, [buildingStyle, darkMode, styleLoaded]);

  // Update highway & trail shield labels immediately when switching language (繁 / 简 / EN)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleLoaded) return;
    if (map.getLayer('hk-highway-route-shields')) {
      map.setLayoutProperty('hk-highway-route-shields', 'text-field', buildHighwayShieldTextExpr(lang));
    }
    if (map.getLayer('hk-trail-shields')) {
      map.setLayoutProperty('hk-trail-shields', 'text-field', buildTrailShieldTextExpr(lang));
    }
  }, [lang, styleLoaded]);

  // Cursor hint when pickLocationMode is active
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    map.getCanvas().style.cursor = pickLocationMode ? 'crosshair' : '';
  }, [pickLocationMode]);

  // Update MTR background network GeoJSON
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleLoaded) return;
    const lineSrc = map.getSource('mtr-network-lines') as maplibregl.GeoJSONSource | undefined;
    const stSrc = map.getSource('mtr-network-stations') as maplibregl.GeoJSONSource | undefined;
    const exitLinkSrc = map.getSource('mtr-network-exit-links') as maplibregl.GeoJSONSource | undefined;
    const exitSrc = map.getSource('mtr-network-exits') as maplibregl.GeoJSONSource | undefined;
    if (!lineSrc || !stSrc) return;

    if (!showMtrNetwork || !mtrNetwork) {
      lineSrc.setData(EMPTY_FC);
      stSrc.setData(EMPTY_FC);
      exitLinkSrc?.setData(EMPTY_FC);
      exitSrc?.setData(EMPTY_FC);
      return;
    }

    // Parallel track offsets so shared corridors (AEL Teal vs TCL Orange, KTL Green vs TWL Red, TKL Purple vs ISL Blue) are ALL clearly visible!
    const lineOffsets: Record<string, number> = {
      AEL: 4,
      TCL: -4,
      KTL: 3.5,
      TWL: -3.5,
      TKL: 3,
      ISL: -2.5,
    };

    const dimmed = Boolean(routeDetail);
    const lineFeatures: GeoJSON.Feature[] = [];
    for (const line of mtrNetwork.lines) {
      const offset = lineOffsets[line.code] ?? 0;
      if (line.coordinates.length >= 2) {
        lineFeatures.push({
          type: 'Feature',
          properties: {
            color: line.color,
            width: dimmed ? 2.8 : 4.5,
            opacity: dimmed ? 0.3 : 0.88,
            offset,
          },
          geometry: { type: 'LineString', coordinates: line.coordinates.map(([lat, lng]) => [lng, lat]) },
        });
      }
      for (const br of line.branches) {
        if (br.length >= 2) {
          lineFeatures.push({
            type: 'Feature',
            properties: {
              color: line.color,
              width: dimmed ? 2.8 : 4.5,
              opacity: dimmed ? 0.3 : 0.88,
              offset,
            },
            geometry: { type: 'LineString', coordinates: br.map(([lat, lng]) => [lng, lat]) },
          });
        }
      }
    }

    const activeMtrCode = routeDetail?.route.mode === 'MTR' ? routeDetail.route.route : null;
    const stationFeatures: GeoJSON.Feature[] = mtrNetwork.stations.map((st) => {
      const onActiveLine = activeMtrCode ? st.lines.includes(activeMtrCode) : false;
      return {
        type: 'Feature',
        properties: {
          code: st.code,
          primaryLine: st.lines[0] || 'TWL',
          label: onActiveLine ? '' : pickLang(lang, st.nameTc, st.nameSc, st.nameEn),
          color: mtrNetwork.lines.find((l) => l.code === st.lines[0])?.color ?? '#AC2E44',
          radius: st.lines.length > 1 ? (dimmed ? 4 : 5.5) : dimmed ? 3 : 4,
          opacity: dimmed ? 0.35 : 0.92,
          labelOpacity: dimmed ? 0.42 : 0.92,
        },
        geometry: { type: 'Point', coordinates: [st.lng, st.lat] },
      };
    });

    lineSrc.setData({ type: 'FeatureCollection', features: lineFeatures });
    stSrc.setData({ type: 'FeatureCollection', features: stationFeatures });

    // Build MTR Station Exits + Landmarks & Underground Concourse Connectors
    if (exitSrc && exitLinkSrc) {
      const stByCode = new Map(mtrNetwork.stations.map((s) => [s.code, s]));
      const focusedStationCode = selectedStop?.mode === 'MTR' ? selectedStop.stopId : null;
      const exitFeatures: GeoJSON.Feature[] = [];
      const linkFeatures: GeoJSON.Feature[] = [];

      for (const ex of mtrNetwork.exits ?? []) {
        const st = stByCode.get(ex.stationCode);
        const focused = focusedStationCode === ex.stationCode;
        const lm = pickLang(lang, ex.landmarkTc, ex.landmarkSc, ex.landmarkEn);
        const acc = ex.accessible ? '♿' : '';
        const stName = st ? pickLang(lang, st.nameTc, st.nameSc, st.nameEn) : ex.stationCode;

        let compactLabel: string;
        let fullLabel: string;
        if (lm) {
          // Use concise primary landmark on map badges so pills stay sleek single-line without overlapping
          const primaryLm = lm.split(/\s*\/\s*/)[0].trim();
          const shortLm =
            lang === 'en'
              ? primaryLm.length > 15
                ? `${primaryLm.slice(0, 14)}…`
                : primaryLm
              : primaryLm.length > 7
                ? `${primaryLm.slice(0, 7)}…`
                : primaryLm;
          const medLm =
            lang === 'en'
              ? primaryLm.length > 22
                ? `${primaryLm.slice(0, 21)}…`
                : primaryLm
              : primaryLm.length > 10
                ? `${primaryLm.slice(0, 10)}…`
                : primaryLm;
          compactLabel = `${ex.ref}${acc} ${shortLm}`;
          fullLabel =
            lang === 'en'
              ? `Exit ${ex.ref}${acc} · ${medLm}`
              : `${ex.ref}出口${acc} · ${medLm}`;
        } else {
          compactLabel = lang === 'en' ? `Exit ${ex.ref}${acc}` : `${ex.ref}出口${acc}`;
          fullLabel =
            lang === 'en'
              ? `${stName} ${ex.ref}${acc}`
              : `${stName} ${ex.ref}出口${acc}`;
        }

        exitFeatures.push({
          type: 'Feature',
          properties: {
            id: ex.id,
            stationCode: ex.stationCode,
            ref: ex.ref,
            focused,
            compactLabel,
            fullLabel,
            sortKey: focused ? 0 : lm ? 1 : 5,
          },
          geometry: { type: 'Point', coordinates: [ex.lng, ex.lat] },
        });

        if (st) {
          linkFeatures.push({
            type: 'Feature',
            properties: { focused },
            geometry: {
              type: 'LineString',
              coordinates: [
                [st.lng, st.lat],
                [ex.lng, ex.lat],
              ],
            },
          });
        }
      }

      exitLinkSrc.setData({ type: 'FeatureCollection', features: linkFeatures });
      exitSrc.setData({ type: 'FeatureCollection', features: exitFeatures });
    }
  }, [mtrNetwork, showMtrNetwork, routeDetail, selectedStop, lang, styleLoaded]);

  // Update Strategic Traffic Detectors layer
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleLoaded) return;
    const src = map.getSource('traffic-detectors') as maplibregl.GeoJSONSource | undefined;
    if (!src) return;
    if (!showTrafficLayer || trafficDetectors.length === 0) {
      src.setData(EMPTY_FC);
      return;
    }
    src.setData({
      type: 'FeatureCollection',
      features: trafficDetectors.map((det) => ({
        type: 'Feature',
        properties: {
          color:
            det.status === 'congested'
              ? '#ef4444'
              : det.status === 'moderate'
                ? '#f59e0b'
                : det.status === 'smooth'
                  ? '#10b981'
                  : '#64748b',
          radius: det.status === 'congested' ? 7 : 5,
          speed: det.speedKmh ?? '--',
          road: lang === 'en' ? det.roadNameEn : det.roadNameTc,
          vol: det.volume ?? '--',
          occ: det.occupancy ?? '--',
        },
        geometry: { type: 'Point', coordinates: [det.lng, det.lat] },
      })),
    });
  }, [trafficDetectors, showTrafficLayer, lang, styleLoaded]);

  // Update Speed Enforcement Cameras markers
  useEffect(() => {
    const map = mapRef.current;
    cameraMarkersRef.current.forEach((m) => m.remove());
    cameraMarkersRef.current = [];
    if (!map || !styleLoaded || !showCameraLayer || speedCameras.length === 0) return;

    for (const cam of speedCameras.slice(0, 180)) {
      const el = document.createElement('div');
      el.style.cssText =
        'width:20px;height:20px;border-radius:5px;background:#1e293b;border:2px solid #f59e0b;color:#fbbf24;display:flex;align-items:center;justify-content:center;font-size:10px;box-shadow:0 2px 6px rgba(0,0,0,0.4);cursor:pointer;';
      el.textContent = '📷';
      el.title = lang === 'en' ? cam.locationEn : cam.locationTc;
      const m = new maplibregl.Marker({ element: el }).setLngLat([cam.lng, cam.lat]).addTo(map);
      cameraMarkersRef.current.push(m);
    }
  }, [speedCameras, showCameraLayer, lang, styleLoaded]);

  // Render IMMERSIVE 3D ELEVATED ROUTE RIBBON + 3D VERTICAL STOP BEACONS + Floating Stop Markers
  useEffect(() => {
    const map = mapRef.current;
    stopMarkersRef.current.forEach((m) => m.remove());
    stopMarkersRef.current = [];
    if (!map || !styleLoaded) return;

    const lineSrc = map.getSource('route-ground-lines') as maplibregl.GeoJSONSource | undefined;
    const ribbonSrc = map.getSource('route-3d-ribbons') as maplibregl.GeoJSONSource | undefined;
    const pillarSrc = map.getSource('route-3d-pillars') as maplibregl.GeoJSONSource | undefined;
    if (!lineSrc || !ribbonSrc || !pillarSrc) return;

    if (!routeDetail) {
      lineSrc.setData(EMPTY_FC);
      ribbonSrc.setData(EMPTY_FC);
      pillarSrc.setData(EMPTY_FC);
      return;
    }

    const { route, stops, geometry } = routeDetail;
    const routeColor = route.color || '#E31E24';
    const hasSegments =
      showDynamicRouteTraffic &&
      routeDynamics &&
      routeDynamics.routeId === route.id &&
      routeDynamics.segments.length > 0;

    const fromIdx = selectedStop
      ? stops.findIndex((s) => s.stopId === selectedStop.stopId && s.mode === selectedStop.mode)
      : -1;
    const toIdx = destinationStop
      ? stops.findIndex((s) => s.stopId === destinationStop.stopId && s.mode === destinationStop.mode)
      : -1;
    const hasJourney = fromIdx >= 0 && toIdx >= 0 && fromIdx !== toIdx;
    const spanMin = Math.min(fromIdx, toIdx);
    const spanMax = Math.max(fromIdx, toIdx);

    const lineFeatures: GeoJSON.Feature[] = [];
    const ribbonFeatures: GeoJSON.Feature[] = [];

    if (hasSegments) {
      routeDynamics.segments.forEach((seg, idx) => {
        if (seg.coordinates.length < 2) return;
        const inJourney = hasJourney && idx >= spanMin && idx < spanMax;
        const segColor = TRAFFIC_HEX[seg.status];

        lineFeatures.push({
          type: 'Feature',
          properties: {
            color: segColor,
            glowColor: inJourney ? '#38bdf8' : segColor,
          },
          geometry: {
            type: 'LineString',
            coordinates: seg.coordinates.map(([lat, lng]) => [lng, lat]),
          },
        });

        const poly = polylineToRibbonPolygon(seg.coordinates, inJourney ? 18 : 13);
        if (poly) {
          ribbonFeatures.push({
            type: 'Feature',
            properties: {
              color: segColor,
              base: inJourney ? 10 : 6,
              height: inJourney ? 40 : 26,
            },
            geometry: { type: 'MultiPolygon', coordinates: poly },
          });
        }
      });
    } else if (geometry.length >= 2) {
      lineFeatures.push({
        type: 'Feature',
        properties: { color: routeColor, glowColor: routeColor },
        geometry: {
          type: 'LineString',
          coordinates: geometry.map(([lat, lng]) => [lng, lat]),
        },
      });
      const poly = polylineToRibbonPolygon(geometry, 14);
      if (poly) {
        ribbonFeatures.push({
          type: 'Feature',
          properties: { color: routeColor, base: 6, height: 26 },
          geometry: { type: 'MultiPolygon', coordinates: poly },
        });
      }
    }

    // 3D Vertical Stop Beacon Pillars rising cleanly from every stop along the route
    const pillarFeatures: GeoJSON.Feature[] = stops.map((st, idx) => {
      const isSel = selectedStop?.stopId === st.stopId && selectedStop?.mode === st.mode;
      const isDest = destinationStop?.stopId === st.stopId && destinationStop?.mode === st.mode;
      const isTerminal = idx === 0 || idx === stops.length - 1;
      const color = isSel ? '#0ea5e9' : isDest ? '#8b5cf6' : isTerminal ? '#10b981' : routeColor;
      const height = isSel || isDest ? 120 : isTerminal ? 85 : 52;
      const radius = isSel || isDest ? 18 : isTerminal ? 14 : 10;
      return {
        type: 'Feature',
        properties: { color, height },
        geometry: { type: 'Polygon', coordinates: createPillarPolygon(st.lat, st.lng, radius, 8) },
      };
    });

    lineSrc.setData({ type: 'FeatureCollection', features: lineFeatures });
    ribbonSrc.setData({ type: 'FeatureCollection', features: ribbonFeatures });
    pillarSrc.setData({ type: 'FeatureCollection', features: pillarFeatures });

    // Interactive 3D Pole-Top Signboards (# + Stop/Station Name perched atop every 3D pole across ALL transport modes!)
    const poleEntries: {
      marker: maplibregl.Marker;
      nameSpan: HTMLElement | null;
      lat: number;
      poleHeight: number;
      idx: number;
      alwaysShowName: boolean;
    }[] = [];

    const isRailOrFerry = route.mode === 'MTR' || route.mode === 'LRT' || route.mode === 'FERRY';

    stops.forEach((st, idx) => {
      const isSel = selectedStop?.stopId === st.stopId && selectedStop?.mode === st.mode;
      const isDest = destinationStop?.stopId === st.stopId && destinationStop?.mode === st.mode;
      const isStart = idx === 0;
      const isEnd = idx === stops.length - 1;
      const isTerminal = isStart || isEnd;
      const poleHeight = isSel || isDest ? 120 : isTerminal ? 85 : 52;

      const fullLabel = pickLang(lang, st.nameTc, st.nameSc, st.nameEn);
      const shortLabel = cleanStopSignName(fullLabel);
      const seqNum = String(st.seq ?? idx + 1);

      const pillBg = isSel
        ? '#0284c7'
        : isDest
          ? '#7c3aed'
          : darkMode
            ? 'rgba(15, 23, 42, 0.93)'
            : 'rgba(255, 255, 255, 0.96)';
      const pillTxt = isSel || isDest ? '#ffffff' : darkMode ? '#f8fafc' : '#0f172a';
      const borderCol = isSel || isDest ? '#ffffff' : isStart ? '#10b981' : routeColor;
      const numBg = isSel
        ? '#0369a1'
        : isDest
          ? '#5b21b6'
          : isStart
            ? '#059669'
            : routeColor;

      const el = document.createElement('div');
      el.style.zIndex = String(isSel || isDest ? 45 : isTerminal ? 28 : 15);
      el.style.cursor = 'pointer';
      el.innerHTML = `
        <div style="display:flex;flex-direction:column;align-items:center;user-select:none;">
          <div style="
            display:inline-flex;align-items:center;gap:4px;
            background:${pillBg};color:${pillTxt};
            border:${isSel || isDest ? '2px' : '1.5px'} solid ${borderCol};
            border-radius:9999px;padding:2px 7px 2px 3px;
            box-shadow:0 6px 16px rgba(2,6,23,0.48);
            backdrop-filter:blur(6px);
            white-space:nowrap;
          ">
            <span style="
              min-width:${isSel || isDest ? '19px' : '17px'};
              height:${isSel || isDest ? '19px' : '17px'};
              padding:0 4px;
              border-radius:9999px;
              background:${numBg};color:#ffffff;
              display:inline-flex;align-items:center;justify-content:center;
              font-size:${isSel || isDest ? '10.5px' : '9.5px'};
              font-weight:900;line-height:1;
            ">${escapeHtml(seqNum)}</span>
            <span data-stop-name style="
              font-size:${isSel || isDest ? '11.5px' : '10.5px'};
              font-weight:800;line-height:1.2;
              max-width:146px;overflow:hidden;text-overflow:ellipsis;
            ">${escapeHtml(shortLabel)}</span>
          </div>
          <span style="
            width:0;height:0;
            border-left:4px solid transparent;
            border-right:4px solid transparent;
            border-top:5px solid ${borderCol};
            margin-top:-0.5px;
          "></span>
        </div>
      `;
      el.title = `#${seqNum} ${fullLabel}`;
      el.addEventListener('click', (ev) => {
        ev.stopPropagation();
        onSelectStop(st);
      });

      const marker = new maplibregl.Marker({ element: el, anchor: 'bottom' })
        .setLngLat([st.lng, st.lat])
        .addTo(map);
      stopMarkersRef.current.push(marker);
      poleEntries.push({
        marker,
        nameSpan: el.querySelector('[data-stop-name]') as HTMLElement | null,
        lat: st.lat,
        poleHeight,
        idx,
        alwaysShowName: isSel || isDest || isTerminal,
      });
    });

    // Keep every signboard perched cleanly on top of its 3D pole across zoom & pitch,
    // and adaptively declutter intermediate stop names only when zoomed far out on dense 30+ stop bus routes
    const updatePoleSignboards = () => {
      const zoom = map.getZoom();
      const pitchRad = (map.getPitch() * Math.PI) / 180;
      const step = isRailOrFerry
        ? zoom >= 11.3
          ? 1
          : 2
        : zoom >= 13.3
          ? 1
          : zoom >= 12.3
            ? 2
            : zoom >= 11.5
              ? 4
              : 999;

      for (const entry of poleEntries) {
        const mpp = metersPerPixel(entry.lat, zoom);
        const lift = (entry.poleHeight / mpp) * Math.sin(pitchRad) + 2;
        entry.marker.setOffset([0, -Math.min(lift, 260)]);

        if (entry.nameSpan) {
          const showName = entry.alwaysShowName || entry.idx % step === 0;
          entry.nameSpan.style.display = showName ? 'inline-block' : 'none';
          const pill = entry.nameSpan.parentElement;
          if (pill) {
            pill.style.padding = showName ? '2px 7px 2px 3px' : '2px';
          }
        }
      }
    };

    updatePoleSignboards();
    map.on('zoom', updatePoleSignboards);
    map.on('pitch', updatePoleSignboards);

    return () => {
      map.off('zoom', updatePoleSignboards);
      map.off('pitch', updatePoleSignboards);
    };
  }, [
    routeDetail,
    routeDynamics,
    showDynamicRouteTraffic,
    selectedStop,
    destinationStop,
    darkMode,
    lang,
    styleLoaded,
    onSelectStop,
  ]);

  // Fit 3D camera cleanly when a new route is selected
  const lastFittedIdRef = useRef<string | null>(null);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleLoaded || !routeDetail) {
      lastFittedIdRef.current = null;
      setIsTouring(false);
      return;
    }
    if (lastFittedIdRef.current === routeDetail.route.id) return;
    lastFittedIdRef.current = routeDetail.route.id;
    setIsTouring(false);
    setTourProgress(0);

    const pts =
      routeDetail.geometry.length >= 2
        ? routeDetail.geometry
        : routeDetail.stops.map((s) => [s.lat, s.lng] as [number, number]);
    if (pts.length >= 2) {
      const bounds = new maplibregl.LngLatBounds();
      for (const [lat, lng] of pts) bounds.extend([lng, lat]);
      const mobileBottom = Math.min(Math.round(window.innerHeight * 0.54) + 50, window.innerHeight - 160);
      map.fitBounds(bounds, {
        padding: isDesktop
          ? { top: 80, bottom: 80, left: Math.max(40, sidebarOffsetLeft), right: 60 }
          : { top: 76, bottom: Math.max(mobileBottom, 260), left: 26, right: 26 },
        pitch: pitchPreset,
        bearing: -18,
        maxZoom: 15.6,
        duration: 900,
      });
    }
  }, [routeDetail, isDesktop, sidebarOffsetLeft, styleLoaded, pitchPreset]);

  // Render Live 3D VEHICLE MODELS (MTR trains, double-decker buses, minibuses, light rail) riding the ribbon
  useEffect(() => {
    const map = mapRef.current;
    vehicleMarkersRef.current.forEach((v) => v.marker.remove());
    vehicleMarkersRef.current = [];
    if (!map || !styleLoaded) return;

    const partsSrc = map.getSource('live-vehicles-3d') as maplibregl.GeoJSONSource | undefined;
    const shadowSrc = map.getSource('live-vehicles-shadow') as maplibregl.GeoJSONSource | undefined;
    const clearModels = () => {
      partsSrc?.setData(EMPTY_FC);
      shadowSrc?.setData(EMPTY_FC);
    };

    if (
      !partsSrc ||
      !shadowSrc ||
      !routeDetail ||
      !routeDynamics ||
      routeDynamics.routeId !== routeDetail.route.id ||
      routeDynamics.vehicles.length === 0
    ) {
      clearModels();
      return;
    }

    const geom: [number, number][] =
      routeDetail.geometry.length >= 2
        ? routeDetail.geometry
        : routeDetail.stops.map((s) => [s.lat, s.lng]);
    const sampler = buildPolylineSampler(geom);
    if (sampler.totalMeters <= 0) {
      clearModels();
      return;
    }

    const routeColor = routeDetail.route.color || '#E31E24';
    const stops = routeDetail.stops;

    // Work out which ribbon height each vehicle rides on (journey span ribbon is raised to 40m)
    const hasSegments = showDynamicRouteTraffic && routeDynamics.segments.length > 0;
    const fromIdx = selectedStop
      ? stops.findIndex((s) => s.stopId === selectedStop.stopId && s.mode === selectedStop.mode)
      : -1;
    const toIdx = destinationStop
      ? stops.findIndex((s) => s.stopId === destinationStop.stopId && s.mode === destinationStop.mode)
      : -1;
    const hasJourney = hasSegments && fromIdx >= 0 && toIdx >= 0 && fromIdx !== toIdx;
    const spanMin = Math.min(fromIdx, toIdx);
    const spanMax = Math.max(fromIdx, toIdx);

    const createdAt = Date.now();
    const isMobile = window.innerWidth < 1024;

    const items = routeDynamics.vehicles.map((v) => {
      const travelSign: 1 | -1 =
        v.speedProgressPerSec !== 0
          ? v.speedProgressPerSec > 0
            ? 1
            : -1
          : v.direction === 'REVERSE'
            ? -1
            : 1;
      const nextIdx = stops.findIndex((s) => s.seq === v.nextStopSeq);
      const segIdx = travelSign === 1 ? nextIdx - 1 : nextIdx;
      const inJourney = hasJourney && segIdx >= spanMin && segIdx < spanMax;
      const deck = (inJourney ? 40 : 26) + 0.6;

      // Compact floating live ETA tag hovering above each 3D vehicle (with child-friendly side-profile train/bus!)
      const el = document.createElement('div');
      el.style.pointerEvents = 'none';
      const isRev = travelSign === -1;
      const etaLabel = v.etaToNextStopMin < 0.7 ? '進站' : `${Math.round(v.etaToNextStopMin)}分`;
      const dot = VEHICLE_TAG_DOT[v.trafficStatus] ?? '#22c55e';
      el.innerHTML = `
        <div style="
          display:inline-flex;align-items:center;gap:4px;
          background:rgba(2,6,23,0.9);color:#ffffff;
          border:1.5px solid ${isRev ? '#38bdf8' : routeColor};
          border-radius:9999px;padding:2px 7px;
          font-size:10px;font-weight:800;white-space:nowrap;line-height:1.35;
          box-shadow:0 4px 12px rgba(2,6,23,0.5);
          backdrop-filter:blur(4px);
        ">
          <span style="width:6px;height:6px;border-radius:9999px;background:${dot};box-shadow:0 0 6px ${dot};display:inline-block;flex-shrink:0;"></span>
          ${isRev ? '<span style="font-size:8.5px;color:#7dd3fc;">◀</span>' : ''}
          <span style="display:inline-flex;align-items:center;">${createVehicleSideSvg(v.mode, routeColor, isRev, 22, 13)}</span>
          ${!isRev ? '<span style="font-size:8.5px;opacity:0.85;">▶</span>' : ''}
          <span style="color:#fde047;">${escapeHtml(etaLabel)}</span>
        </div>
      `;
      const marker = new maplibregl.Marker({ element: el, anchor: 'bottom' })
        .setLngLat([v.lng, v.lat])
        .addTo(map);

      return { vehicle: v, marker, travelSign, deck };
    });

    vehicleMarkersRef.current = items.map(({ marker, vehicle }) => ({ marker, vehicle }));

    let lastTops: { lat: number; top: number }[] = [];

    // Lift the ETA tags so they float just above each vehicle roof (accounts for zoom & 3D pitch)
    const updateTagOffsets = () => {
      const zoom = map.getZoom();
      const pitchRad = (map.getPitch() * Math.PI) / 180;
      const showTags = zoom >= 12.8;
      items.forEach((it, i) => {
        const info = lastTops[i];
        const el = it.marker.getElement();
        el.style.display = showTags && info ? '' : 'none';
        if (!info) return;
        const mpp = metersPerPixel(info.lat, zoom);
        const lift = (info.top / mpp) * Math.sin(pitchRad) + 6;
        it.marker.setOffset([0, -Math.min(lift, 220)]);
      });
    };

    const renderFrame = () => {
      const zoom = map.getZoom();
      const elapsedSec = (Date.now() - createdAt) / 1000;
      const parts: GeoJSON.Feature[] = [];
      const shadows: GeoJSON.Feature[] = [];
      const tops: { lat: number; top: number }[] = [];

      for (const it of items) {
        const ratio = Math.min(
          0.995,
          Math.max(0.005, it.vehicle.progressRatio + it.vehicle.speedProgressPerSec * elapsedSec),
        );
        const model = buildVehicleModel(
          it.vehicle,
          sampler,
          ratio * sampler.totalMeters,
          it.travelSign,
          routeColor,
          it.deck,
          zoom,
        );
        parts.push(...model.parts);
        shadows.push(...model.shadows);
        tops.push({ lat: model.anchor.lat, top: model.topAltitude });
        it.marker.setLngLat([model.anchor.lng, model.anchor.lat]);
      }

      partsSrc.setData({ type: 'FeatureCollection', features: parts });
      shadowSrc.setData({ type: 'FeatureCollection', features: shadows });
      lastTops = tops;
      updateTagOffsets();
    };

    renderFrame();

    // Smooth gliding: ~4 fps on desktop, ~2.5 fps on mobile (keeps iPhone GPU + touch fully responsive)
    const frameMs = isMobile ? 400 : 250;
    const tick = window.setInterval(() => {
      if (document.visibilityState === 'hidden') return;
      renderFrame();
    }, frameMs);

    // Rebuild model scale immediately after zooming so vehicles stay legible, and re-lift tags on pitch
    const onZoomEnd = () => renderFrame();
    const onPitch = () => updateTagOffsets();
    map.on('zoomend', onZoomEnd);
    map.on('pitch', onPitch);
    map.on('zoom', onPitch);

    return () => {
      window.clearInterval(tick);
      map.off('zoomend', onZoomEnd);
      map.off('pitch', onPitch);
      map.off('zoom', onPitch);
      items.forEach((it) => it.marker.remove());
      clearModels();
    };
  }, [routeDetail, routeDynamics, styleLoaded, showDynamicRouteTraffic, selectedStop, destinationStop]);

  // Render 3D Elevated Yellow-Dotted Pedestrian Walkway & Signalized Traffic-Light Crossings
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleLoaded) return;
    const lineSrc = map.getSource('walk-route-line') as maplibregl.GeoJSONSource | undefined;
    const ribbonSrc = map.getSource('walk-3d-ribbon') as maplibregl.GeoJSONSource | undefined;
    const crossSrc = map.getSource('walk-crossings') as maplibregl.GeoJSONSource | undefined;
    if (!lineSrc || !ribbonSrc) return;

    if (!walkRoute || walkRoute.coordinates.length < 2) {
      lineSrc.setData(EMPTY_FC);
      ribbonSrc.setData(EMPTY_FC);
      crossSrc?.setData(EMPTY_FC);
      return;
    }

    lineSrc.setData({
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: {},
          geometry: {
            type: 'LineString',
            coordinates: walkRoute.coordinates.map(([lat, lng]) => [lng, lat]),
          },
        },
      ],
    });

    const ribbonPoly = polylineToRibbonPolygon(walkRoute.coordinates, 5.5);
    ribbonSrc.setData(
      ribbonPoly
        ? {
            type: 'FeatureCollection',
            features: [{ type: 'Feature', properties: {}, geometry: { type: 'MultiPolygon', coordinates: ribbonPoly } }],
          }
        : EMPTY_FC,
    );

    crossSrc?.setData({
      type: 'FeatureCollection',
      features: (walkRoute.crossings ?? []).map((cr) => ({
        type: 'Feature',
        properties: { kind: cr.kind },
        geometry: { type: 'Point', coordinates: [cr.lng, cr.lat] },
      })),
    });
  }, [walkRoute, styleLoaded]);

  // Render Real-Time User GPS as a 3D Standing Human Figurine + Flat Ground Compass Beam!
  // Reuses existing MapLibre markers in-place (zero DOM/SVG churn on iOS Safari compass updates!)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleLoaded) return;

    if (!userPosition) {
      userConeMarkerRef.current?.remove();
      userConeMarkerRef.current = null;
      userMarkerRef.current?.remove();
      userMarkerRef.current = null;
      userAvatarKeyRef.current = '';
      lastFollowCameraRef.current = null;
      return;
    }

    const hasHeading = userPosition.headingDeg !== null && Number.isFinite(userPosition.headingDeg);
    const isMoving = (userPosition.speedMps ?? 0) > 0.4;

    // 1. Ground-flat compass beam & pulsing spot (`pitchAlignment: 'map'`) — update in place!
    if (!userConeMarkerRef.current) {
      const coneEl = document.createElement('div');
      coneEl.style.pointerEvents = 'none';
      coneEl.innerHTML = createGroundCompassConeHtml(userPosition.headingDeg, 104);
      userConeMarkerRef.current = new maplibregl.Marker({
        element: coneEl,
        anchor: 'center',
        rotationAlignment: 'map',
        pitchAlignment: 'map',
      })
        .setLngLat([userPosition.lng, userPosition.lat])
        .addTo(map);
    } else {
      userConeMarkerRef.current.setLngLat([userPosition.lng, userPosition.lat]);
      const rotor = userConeMarkerRef.current
        .getElement()
        .querySelector('[data-hk-compass-rotor]') as HTMLElement | null;
      if (rotor) {
        rotor.style.opacity = hasHeading ? '1' : '0';
        if (hasHeading) rotor.style.transform = `rotate(${userPosition.headingDeg}deg)`;
      }
    }

    // 2. Upright standing 3D Human Figurine (`pitchAlignment: 'viewport'`) — only re-render HTML if lang/moving changes!
    const avatarKey = `${lang}:${isMoving ? '1' : '0'}`;
    if (!userMarkerRef.current) {
      const humanEl = document.createElement('div');
      humanEl.style.pointerEvents = 'none';
      humanEl.innerHTML = create3DHumanAvatarHtml(lang, isMoving);
      userAvatarKeyRef.current = avatarKey;
      userMarkerRef.current = new maplibregl.Marker({
        element: humanEl,
        anchor: 'bottom',
        offset: [0, 6],
        rotationAlignment: 'viewport',
        pitchAlignment: 'viewport',
      })
        .setLngLat([userPosition.lng, userPosition.lat])
        .addTo(map);
    } else {
      userMarkerRef.current.setLngLat([userPosition.lng, userPosition.lat]);
      if (userAvatarKeyRef.current !== avatarKey) {
        userMarkerRef.current.getElement().innerHTML = create3DHumanAvatarHtml(lang, isMoving);
        userAvatarKeyRef.current = avatarKey;
      }
    }

    // Throttle follow-camera easing so iOS Safari touch taps & gestures are never interrupted
    if (followMe && !isTouring) {
      const now = Date.now();
      const prev = lastFollowCameraRef.current;
      const moved = prev ? haversineMeters(prev.lat, prev.lng, userPosition.lat, userPosition.lng) : Infinity;
      const headingDelta =
        prev && hasHeading && prev.heading !== null
          ? Math.abs((((userPosition.headingDeg! - prev.heading) % 360) + 540) % 360 - 180)
          : hasHeading && !prev?.heading
            ? 180
            : 0;

      if (!prev || (now - prev.ts >= 900 && (moved >= 6 || headingDelta >= 12))) {
        lastFollowCameraRef.current = {
          lat: userPosition.lat,
          lng: userPosition.lng,
          heading: hasHeading ? userPosition.headingDeg! : null,
          ts: now,
        };
        map.easeTo({
          center: [userPosition.lng, userPosition.lat],
          bearing: hasHeading ? userPosition.headingDeg! : map.getBearing(),
          pitch: 62,
          zoom: Math.max(map.getZoom(), 16.3),
          duration: 450,
        });
      }
    }
  }, [userPosition, followMe, isTouring, styleLoaded, lang]);

  // Pan on explicit focusPoint
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleLoaded || !focusPoint) return;
    setIsTouring(false);
    map.flyTo({
      center: [focusPoint.lng, focusPoint.lat],
      zoom: focusPoint.zoom ?? Math.max(map.getZoom(), 15.6),
      pitch: pitchPreset,
      duration: 750,
    });
  }, [focusPoint, styleLoaded, pitchPreset]);

  // IMMERSIVE 3D ROUTE FLY-THROUGH TOUR ANIMATION LOOP!
  useEffect(() => {
    const map = mapRef.current;
    if (!isTouring || !map || !routeDetail) return;

    const geom: [number, number][] =
      routeDetail.geometry.length >= 2
        ? routeDetail.geometry
        : routeDetail.stops.map((s) => [s.lat, s.lng]);
    if (geom.length < 2) {
      setIsTouring(false);
      return;
    }

    let rafId = 0;
    let lastTs = performance.now();
    let ratio = tourProgress >= 0.99 ? 0 : tourProgress;
    tourBearingRef.current = map.getBearing();

    const step = (now: number) => {
      const dt = Math.min((now - lastTs) / 1000, 0.1);
      lastTs = now;
      // Complete full route fly-through in ~32s (1x) or ~16s (2x)
      ratio += dt * (tourSpeed === 2 ? 0.062 : 0.031);
      if (ratio >= 1) {
        setTourProgress(1);
        setIsTouring(false);
        return;
      }

      const sample = samplePolylineAtRatio(geom, ratio);
      const smoothBrg = smoothAngleDeg(tourBearingRef.current, sample.bearing, 0.06);
      tourBearingRef.current = smoothBrg;

      map.jumpTo({
        center: [sample.lng, sample.lat],
        zoom: 16.4,
        pitch: 66,
        bearing: smoothBrg,
      });

      setTourProgress(ratio);
      rafId = requestAnimationFrame(step);
    };

    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [isTouring, routeDetail, tourSpeed]);

  const handleCyclePitch = () => {
    const topPitch: 62 | 54 = !isDesktop ? 54 : 62;
    const next: 62 | 54 | 45 | 0 =
      pitchPreset >= 54 ? 45 : pitchPreset === 45 ? 0 : topPitch;
    setPitchPreset(next);
    mapRef.current?.easeTo({ pitch: next, duration: 420 });
  };

  const handleRotateBearing = () => {
    const map = mapRef.current;
    if (!map) return;
    map.easeTo({ bearing: (map.getBearing() + 45) % 360, duration: 400 });
  };

  const handleResetNorth = () => {
    const topPitch = !isDesktop ? 54 : 60;
    mapRef.current?.easeTo({ bearing: 0, pitch: topPitch, duration: 450 });
  };

  return (
    <div className={`relative h-full w-full ${darkMode ? 'bg-[#080e1a]' : 'bg-slate-200'}`}>
      <div
        ref={containerRef}
        className={`h-full w-full z-0 transition-opacity duration-300 ${styleLoaded ? 'opacity-100' : 'opacity-0'}`}
        aria-label="Hong Kong 3D Outline Interactive Transit Map"
      />

      {/* NON-BLOCKING 3D STREAMING STATUS PILL (disappears automatically once vector tiles settle) */}
      {!tilesReady && (
        <div
          style={!isDesktop ? { top: 'calc(var(--mobile-subbar-top) + 42px)' } : { top: '104px' }}
          className="fixed right-3 lg:right-4 z-[845] pointer-events-none inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-slate-900/90 text-sky-300 border border-sky-400/30 shadow-lg text-[10.5px] font-bold backdrop-blur-md"
        >
          <Loader2 className="w-3 h-3 animate-spin shrink-0" />
          <span>{lang === 'en' ? 'Streaming 3D tiles...' : '載入 3D 建築圖層...'}</span>
        </div>
      )}

      {/* MOBILE 1-HANDED ZOOM +/- BUTTONS (40px Apple HIG touch targets; clears left 3D pill & active 3D 巡航 button in Touch UI!) */}
      {!isDesktop && (
        <div
          style={{
            top:
              uiMode === 'touch'
                ? routeDetail
                  ? 'calc(var(--mobile-subbar-top) + 92px)'
                  : 'calc(var(--mobile-subbar-top) + 48px)'
                : 'var(--mobile-subbar-top)',
            left: 'max(12px, env(safe-area-inset-left, 0px))',
          }}
          className="fixed z-[855] flex flex-col rounded-xl bg-white/95 dark:bg-slate-900/95 backdrop-blur-md shadow-lg border border-slate-200/80 dark:border-slate-700 overflow-hidden transition-[top] duration-200"
        >
          <button
            type="button"
            onClick={() => mapRef.current?.zoomIn({ duration: 220 })}
            className="w-10 h-10 flex items-center justify-center text-slate-800 dark:text-white active:bg-slate-200 dark:active:bg-slate-800 border-b border-slate-200/80 dark:border-slate-700 cursor-pointer touch-manipulation"
            aria-label="Zoom in"
          >
            <Plus className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => mapRef.current?.zoomOut({ duration: 220 })}
            className="w-10 h-10 flex items-center justify-center text-slate-800 dark:text-white active:bg-slate-200 dark:active:bg-slate-800 cursor-pointer touch-manipulation"
            aria-label="Zoom out"
          >
            <Minus className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* FLOATING 3D IMMERSIVE CONTROLS & ROUTE FLY-THROUGH BAR */}
      <div
        style={
          !isDesktop
            ? uiMode === 'touch'
              ? { top: 'var(--mobile-subbar-top)', left: 'max(12px, env(safe-area-inset-left, 0px))' }
              : { top: 'var(--mobile-subbar-top)', right: 'max(12px, env(safe-area-inset-right, 0px))' }
            : undefined
        }
        className={`fixed z-[855] flex items-center gap-1.5 flex-wrap pointer-events-none ${
          isDesktop
            ? 'top-[62px] right-4 justify-end max-w-[540px]'
            : uiMode === 'touch'
              ? 'flex-col items-start'
              : 'flex-col items-end'
        }`}
      >
        <div className="pointer-events-auto flex items-center gap-1 px-1.5 md:px-2 py-1 md:py-1.5 rounded-xl bg-slate-900/92 text-white backdrop-blur-xl shadow-xl border border-sky-400/35">
          <span className="hidden md:inline-flex items-center gap-1 text-[10.5px] font-black text-sky-300 px-1">
            <Box className="w-3.5 h-3.5" />
            <span>3D</span>
          </span>

          <button
            type="button"
            onClick={() => setBuildingStyle((b) => (b === 'outline' ? 'blueprint' : 'outline'))}
            className="min-h-[32px] px-2 py-1 rounded-lg bg-white/10 hover:bg-white/20 active:bg-white/25 text-[11px] font-bold transition cursor-pointer inline-flex items-center gap-1 touch-manipulation"
            title="切換建築線框 / 透視風格"
          >
            <Layers className="w-3.5 h-3.5 text-sky-300" />
            <span>{buildingStyle === 'outline' ? (isDesktop ? '線框建築' : '線框') : isDesktop ? '透視藍圖' : '藍圖'}</span>
          </button>

          <button
            type="button"
            onClick={handleCyclePitch}
            className="min-h-[32px] px-2 py-1 rounded-lg bg-white/10 hover:bg-white/20 active:bg-white/25 text-[11px] font-bold tabular-nums transition cursor-pointer touch-manipulation"
            title="切換 3D 傾角"
          >
            {pitchPreset}°
          </button>

          <button
            type="button"
            onClick={handleRotateBearing}
            className="w-8 h-8 flex items-center justify-center rounded-lg bg-white/10 hover:bg-white/20 active:bg-white/25 transition cursor-pointer touch-manipulation"
            title="順時針旋轉 45°"
          >
            <RotateCw className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={handleResetNorth}
            className="w-8 h-8 flex items-center justify-center rounded-lg bg-white/10 hover:bg-white/20 active:bg-white/25 transition cursor-pointer touch-manipulation"
            title="重設正北方向"
          >
            <Compass className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* IMMERSIVE 3D ROUTE FLY-THROUGH BUTTON (appears whenever a route is active!) */}
        {routeDetail && (
          <div className="pointer-events-auto flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-gradient-to-r from-sky-600 to-indigo-600 text-white shadow-xl border border-sky-300/40">
            <button
              type="button"
              onClick={() => {
                if (!isTouring && tourProgress >= 0.99) setTourProgress(0);
                setIsTouring((t) => !t);
              }}
              className="inline-flex items-center gap-1.5 text-[11px] font-extrabold cursor-pointer touch-manipulation"
            >
              {isTouring ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
              <span>{isTouring ? '暫停巡航' : isDesktop ? '沉浸 3D 路線巡航' : '3D 巡航'}</span>
            </button>

            {isTouring && (
              <>
                <span className="text-[10px] font-mono tabular-nums bg-black/25 px-1.5 py-0.5 rounded">
                  {Math.round(tourProgress * 100)}%
                </span>
                <button
                  type="button"
                  onClick={() => setTourSpeed((s) => (s === 1 ? 2 : 1))}
                  className="text-[10px] font-black bg-white/20 hover:bg-white/30 px-1.5 py-0.5 rounded cursor-pointer"
                >
                  {tourSpeed}x
                </button>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export const TransitMap3D = memo(TransitMap3DInner);
