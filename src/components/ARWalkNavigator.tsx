import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Accessibility,
  Building2,
  Camera,
  CameraOff,
  Compass,
  Footprints,
  LocateFixed,
  RotateCcw,
  Sparkles,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type {
  EtaItem,
  Language,
  LiveUserPosition,
  UnifiedStop,
  WalkRouteResponse,
} from '../../shared/types';
import { MODE_META, getModeLabel, pickLang } from '../i18n';
import {
  bearingDeg,
  cardinalLabel,
  formatDistance,
  haversineMeters,
  relativeAngleDeg,
} from '../utils/geo';
import { createFusedOrientationTracker, getScreenOrientationDeg } from '../utils/orientation3d';
import { VehicleSideIcon } from './VehicleSideIcon';

interface DeviceOrientationEventWithWebkit extends DeviceOrientationEvent {
  webkitCompassHeading?: number;
  webkitCompassAccuracy?: number;
}

interface DeviceOrientationStatic {
  requestPermission?: () => Promise<'granted' | 'denied'>;
}

export interface ARWalkNavigatorProps {
  open: boolean;
  lang: Language;
  position: LiveUserPosition | null;
  target: UnifiedStop | null;
  walkRoute: WalkRouteResponse | null;
  targetEtas: EtaItem[];
  isLocating: boolean;
  placeHint?: {
    nearestMtrNameTc?: string;
    nearestMtrNameEn?: string;
    nearestMtrDistMeters?: number;
    nearestExitRef?: string;
    nearestExitLandmarkTc?: string;
    nearestExitLandmarkEn?: string;
    nearestExitAccessible?: boolean;
    addressTc?: string;
    addressEn?: string;
  } | null;
  onClose: () => void;
  onStartGps: () => void;
  onUseIpFallback: () => void;
}

const METERS_PER_DEG_LAT = 111320;

function metersPerDegLng(lat: number): number {
  return 111320 * Math.cos((lat * Math.PI) / 180);
}

/**
 * Projects userPos onto the exact closest segment of the pedestrian walkway polyline
 * (preserving every 90° sidewalk corner & crosswalk turn!) and resamples dense ground dots every `stepMeters`.
 */
function sampleFootpathAhead(
  userLat: number,
  userLng: number,
  targetLat: number,
  targetLng: number,
  routeCoords: [number, number][] | undefined,
  stepMeters = 1.75,
  maxMeters = 82,
): { lat: number; lng: number; distAlong: number; segBearing: number; userAlongStart: number }[] {
  const raw: [number, number][] =
    routeCoords && routeCoords.length >= 2
      ? routeCoords
      : [
          [userLat, userLng],
          [targetLat, targetLng],
        ];

  // Exact perpendicular projection onto closest segment so we never cut sidewalk corners diagonally!
  let bestSegIdx = 0;
  let bestPerp = Infinity;
  let projLat = raw[0][0];
  let projLng = raw[0][1];
  let userAlongStart = 0;
  let cum = 0;

  for (let i = 0; i < raw.length - 1; i++) {
    const [lat1, lng1] = raw[i];
    const [lat2, lng2] = raw[i + 1];
    const mLng = metersPerDegLng((lat1 + lat2) / 2);
    const ax = (lng1 - userLng) * mLng;
    const ay = (lat1 - userLat) * METERS_PER_DEG_LAT;
    const bx = (lng2 - userLng) * mLng;
    const by = (lat2 - userLat) * METERS_PER_DEG_LAT;
    const dx = bx - ax;
    const dy = by - ay;
    const lenSq = dx * dx + dy * dy;
    const segLen = Math.sqrt(lenSq);
    const t = lenSq > 0.01 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / lenSq)) : 0;
    const perp = Math.hypot(ax + dx * t, ay + dy * t);

    if (perp < bestPerp) {
      bestPerp = perp;
      bestSegIdx = i;
      projLat = lat1 + (lat2 - lat1) * t;
      projLng = lng1 + (lng2 - lng1) * t;
      userAlongStart = cum + segLen * t;
    }
    cum += segLen;
  }

  // If user is > 18m off the snapped sidewalk, prepend a short connector to the sidewalk projection point
  const chain: [number, number][] =
    bestPerp > 3.5
      ? [[userLat, userLng], [projLat, projLng], ...raw.slice(bestSegIdx + 1)]
      : [[projLat, projLng], ...raw.slice(bestSegIdx + 1)];

  const last = chain[chain.length - 1];
  if (!last || haversineMeters(last[0], last[1], targetLat, targetLng) > 3) {
    chain.push([targetLat, targetLng]);
  }

  const out: {
    lat: number;
    lng: number;
    distAlong: number;
    segBearing: number;
    userAlongStart: number;
  }[] = [];
  let acc = 0;
  let nextSample = 1.8; // first yellow dot 1.8m in front of feet

  for (let i = 0; i < chain.length - 1 && nextSample <= maxMeters; i++) {
    const [lat1, lng1] = chain[i];
    const [lat2, lng2] = chain[i + 1];
    const segLen = haversineMeters(lat1, lng1, lat2, lng2);
    if (segLen < 0.25) continue;
    const brg = bearingDeg(lat1, lng1, lat2, lng2);

    while (acc + segLen >= nextSample && nextSample <= maxMeters) {
      const t = (nextSample - acc) / segLen;
      out.push({
        lat: lat1 + (lat2 - lat1) * t,
        lng: lng1 + (lng2 - lng1) * t,
        distAlong: nextSample,
        segBearing: brg,
        userAlongStart,
      });
      nextSample += stepMeters;
    }
    acc += segLen;
  }

  return out;
}

export function ARWalkNavigator({
  open,
  lang,
  position,
  target,
  walkRoute,
  targetEtas,
  isLocating,
  placeHint,
  onClose,
  onStartGps,
  onUseIpFallback,
}: ARWalkNavigatorProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const [cameraMode, setCameraMode] = useState<'loading' | 'live' | 'virtual'>('loading');
  const [cameraHint, setCameraHint] = useState<string | null>(null);
  const [needsIosCompassPerm, setNeedsIosCompassPerm] = useState(false);
  const [compassActive, setCompassActive] = useState(false);
  const [northCalibrated, setNorthCalibrated] = useState(false);
  const [isVerticalPoseUI, setIsVerticalPoseUI] = useState(true);
  const [barrierFree, setBarrierFree] = useState(false);
  const [voiceEnabled, setVoiceEnabled] = useState(false);
  const [hasManualCalibration, setHasManualCalibration] = useState(false);

  // High-frequency sensor & drag calibration refs (60fps canvas without React re-render overhead!)
  const headingDegRef = useRef<number>(0);
  const hasLiveSensorRef = useRef(false);
  // Clamped ergonomic AR ground tilt (-28° bird's-eye .. -13.5° upright vertical street view)
  // so holding iPhone vertically (90°) NEVER pushes the yellow dotted ground line off the bottom of the screen!
  const tiltDegRef = useRef<number>(-15);
  const yawOffsetRef = useRef<number>(0);
  const dragStartRef = useRef<{ x: number; y: number; yaw: number; tilt: number } | null>(null);
  const fusedTrackerRef = useRef(createFusedOrientationTracker());
  const northCalibratedRef = useRef(false);
  const verticalPoseRef = useRef(true);

  // Keep latest props in refs for the 60fps canvas render loop
  const posRef = useRef(position);
  posRef.current = position;
  const targetRef = useRef(target);
  targetRef.current = target;
  const routeRef = useRef(walkRoute);
  routeRef.current = walkRoute;
  const etasRef = useRef(targetEtas);
  etasRef.current = targetEtas;
  const langRef = useRef(lang);
  langRef.current = lang;
  const camModeRef = useRef(cameraMode);
  camModeRef.current = cameraMode;
  const barrierFreeRef = useRef(barrierFree);
  barrierFreeRef.current = barrierFree;

  // Seed initial camera heading + feed live GPS walking course into 3D IMU fusion (eliminates urban magnetic drift!)
  useEffect(() => {
    if (!open || !target) return;
    if (position) {
      fusedTrackerRef.current.updateFromGpsFix(
        position.lat,
        position.lng,
        position.accuracyMeters,
        position.speedMps,
      );
      if (position.headingDeg !== null && position.headingDeg !== undefined) {
        fusedTrackerRef.current.seedHeading(position.headingDeg);
      }
    }
    if (hasLiveSensorRef.current) return;
    if (position?.headingDeg !== null && position?.headingDeg !== undefined) {
      headingDegRef.current = position.headingDeg;
    } else if (position) {
      headingDegRef.current =
        walkRoute?.bearingDeg ?? bearingDeg(position.lat, position.lng, target.lat, target.lng);
    }
  }, [open, position, target, walkRoute]);

  // Ensure live GPS tracking is active when AR opens
  useEffect(() => {
    if (!open) return;
    if (!position && !isLocating) {
      onStartGps();
    }
  }, [open, position, isLocating, onStartGps]);

  // Start / Stop smartphone rear camera (`facingMode: environment`)
  const startCamera = useCallback(async () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setCameraMode('virtual');
      setCameraHint(
        lang === 'en'
          ? 'Camera unavailable — using 3D Virtual AR Street Mode (drag to look around)'
          : '此裝置未啟用相機 — 已自動切換至 3D 虛擬實景導航（可左右滑動調整視角）',
      );
      return;
    }

    setCameraMode('loading');
    setCameraHint(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => undefined);
      }
      setCameraMode('live');
    } catch {
      setCameraMode('virtual');
      setCameraHint(
        lang === 'en'
          ? 'Camera permission declined or no webcam — showing 3D Virtual AR View'
          : '相機權限未開啟或無後置鏡頭 — 已切換至 3D 虛擬實景導航模式',
      );
    }
  }, [lang]);

  useEffect(() => {
    if (!open) {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
      return;
    }
    void startCamera();
    return () => {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
    };
  }, [open, startCamera]);

  // Attach dedicated 60fps Gimbal-Lock-Free 3D IMU + Magnetometer Orientation Fusion
  const attachOrientation = useCallback(() => {
    if (typeof window === 'undefined' || !('DeviceOrientationEvent' in window)) return () => undefined;

    const onOrient = (ev: Event) => {
      const e = ev as DeviceOrientationEventWithWebkit;
      const fused = fusedTrackerRef.current.updateFromOrientationEvent(
        {
          alpha: e.alpha,
          beta: e.beta,
          gamma: e.gamma,
          webkitCompassHeading: e.webkitCompassHeading,
          webkitCompassAccuracy: e.webkitCompassAccuracy,
          absolute: e.absolute,
        },
        getScreenOrientationDeg(),
      );

      if (fused.headingDeg !== null && Number.isFinite(fused.headingDeg)) {
        headingDegRef.current = fused.headingDeg;
        if (!hasLiveSensorRef.current) {
          hasLiveSensorRef.current = true;
          setCompassActive(true);
          setNeedsIosCompassPerm(false);
        }
        if (fused.northCalibrated !== northCalibratedRef.current) {
          northCalibratedRef.current = fused.northCalibrated;
          setNorthCalibrated(fused.northCalibrated);
        }
      }

      if (fused.isVerticalPose !== verticalPoseRef.current) {
        verticalPoseRef.current = fused.isVerticalPose;
        setIsVerticalPoseUI(fused.isVerticalPose);
      }

      // Map physical camera elevation (-85° flat .. 0° vertical .. +20° tilted up) into an
      // ergonomic AR ground projection tilt [-27° .. -13.5°] so holding iPhone 90° vertically
      // ALWAYS keeps the yellow dotted sidewalk path & chevrons inside the visible street viewport!
      const mappedGroundTilt = Math.max(
        -27,
        Math.min(-13.5, -14.2 + fused.cameraElevationDeg * 0.22),
      );
      tiltDegRef.current = tiltDegRef.current * 0.82 + mappedGroundTilt * 0.18;
    };

    const hasAbs = 'ondeviceorientationabsolute' in window;
    if (hasAbs) window.addEventListener('deviceorientationabsolute', onOrient, true);
    window.addEventListener('deviceorientation', onOrient, true);

    return () => {
      if (hasAbs) window.removeEventListener('deviceorientationabsolute', onOrient, true);
      window.removeEventListener('deviceorientation', onOrient, true);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    fusedTrackerRef.current.reset();
    if (posRef.current?.headingDeg !== null && posRef.current?.headingDeg !== undefined) {
      fusedTrackerRef.current.seedHeading(posRef.current.headingDeg);
    }
    hasLiveSensorRef.current = false;
    northCalibratedRef.current = false;
    setCompassActive(false);
    setNorthCalibrated(false);

    const DO =
      typeof DeviceOrientationEvent !== 'undefined'
        ? (DeviceOrientationEvent as unknown as DeviceOrientationStatic)
        : null;

    let cleanup = attachOrientation();

    // Detect if iOS 13+ requires an explicit tap to unlock gyroscope/compass inside AR
    const checkTimer = window.setTimeout(() => {
      if (!hasLiveSensorRef.current && DO && typeof DO.requestPermission === 'function') {
        setNeedsIosCompassPerm(true);
      }
    }, 900);

    return () => {
      window.clearTimeout(checkTimer);
      cleanup();
    };
  }, [open, attachOrientation]);

  const handleRequestIosCompass = async () => {
    const DO =
      typeof DeviceOrientationEvent !== 'undefined'
        ? (DeviceOrientationEvent as unknown as DeviceOrientationStatic)
        : null;
    if (DO && typeof DO.requestPermission === 'function') {
      try {
        const res = await DO.requestPermission();
        if (res === 'granted') {
          setNeedsIosCompassPerm(false);
          attachOrientation();
        }
      } catch {
        // user can still swipe horizontally to calibrate
      }
    }
  };

  // Optional Cantonese / Mandarin / English Voice Turn Prompt (`window.speechSynthesis`)
  const speakGuidance = useCallback(
    (forceNow = false) => {
      if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
      if (!target || !position) return;
      if (!voiceEnabled && !forceNow) return;

      const dist =
        walkRoute?.distanceMeters ??
        haversineMeters(position.lat, position.lng, target.lat, target.lng);
      const tName = pickLang(lang, target.nameTc, target.nameSc, target.nameEn);
      const stepTxt = walkRoute?.steps[0]?.instruction || '';
      const msg =
        lang === 'en'
          ? `Head toward ${tName}, ${dist} meters ahead. ${stepTxt}`
          : `前往${tName}，距離約 ${dist} 米。${stepTxt}`;

      try {
        window.speechSynthesis.cancel();
        const utter = new SpeechSynthesisUtterance(msg);
        utter.lang = lang === 'en' ? 'en-US' : lang === 'zh-CN' ? 'zh-CN' : 'zh-HK';
        utter.rate = 1.02;
        window.speechSynthesis.speak(utter);
      } catch {
        // ignore speech synthesis unsupported
      }
    },
    [target, position, walkRoute, lang, voiceEnabled],
  );

  useEffect(() => {
    if (!open || !voiceEnabled) return;
    speakGuidance(true);
    const id = window.setInterval(() => speakGuidance(false), 18000);
    return () => {
      window.clearInterval(id);
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, [open, voiceEnabled, speakGuidance]);

  // 60fps 3D Perspective AR Canvas Renderer (Ground Footpath Carpet + Flowing 3D Chevrons + Floating Destination Portal + Mini-Radar)
  useEffect(() => {
    if (!open) return;
    let rafId = 0;

    const render = (now: number) => {
      const canvas = canvasRef.current;
      if (!canvas) {
        rafId = requestAnimationFrame(render);
        return;
      }

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      if (w <= 0 || h <= 0) {
        rafId = requestAnimationFrame(render);
        return;
      }
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) {
        rafId = requestAnimationFrame(render);
        return;
      }

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, w, h);

      const curPos = posRef.current;
      const curTarget = targetRef.current;
      const curRoute = routeRef.current;
      const curLang = langRef.current;
      const isVirtual = camModeRef.current !== 'live';

      const camYawDeg = ((headingDegRef.current + yawOffsetRef.current) % 360 + 360) % 360;
      const camYawRad = (camYawDeg * Math.PI) / 180;
      const tiltRad = (tiltDegRef.current * Math.PI) / 180;
      const cx = w / 2;
      // Upper-third optical center keeps the 3D ground sidewalk dots squarely visible when holding iPhone 90° vertically!
      const cy = h * 0.4;
      // 58° horizontal field-of-view smartphone camera lens
      const focal = (w / 2) / Math.tan((29 * Math.PI) / 180);
      const horizonY = cy + Math.tan(tiltRad) * focal;

      // 1. Virtual 3D Cyber-Street Horizon Backdrop (when desktop has no camera or user toggles Virtual mode)
      if (isVirtual) {
        const skyGrad = ctx.createLinearGradient(0, 0, 0, Math.max(horizonY, 60));
        skyGrad.addColorStop(0, '#040914');
        skyGrad.addColorStop(0.65, '#0b192f');
        skyGrad.addColorStop(1, '#0f294a');
        ctx.fillStyle = skyGrad;
        ctx.fillRect(0, 0, w, Math.max(0, horizonY));

        const groundGrad = ctx.createLinearGradient(0, Math.max(0, horizonY), 0, h);
        groundGrad.addColorStop(0, '#071526');
        groundGrad.addColorStop(0.4, '#08111f');
        groundGrad.addColorStop(1, '#030712');
        ctx.fillStyle = groundGrad;
        ctx.fillRect(0, Math.max(0, horizonY), w, h - Math.max(0, horizonY));

        // Perspective street grid lines rotating with camera yaw
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.14)';
        ctx.lineWidth = 1;
        for (let dist = 4; dist <= 56; dist += 6) {
          const yCam = 1.55 * Math.cos(tiltRad) + dist * Math.sin(tiltRad);
          const zCam = dist * Math.cos(tiltRad) - 1.55 * Math.sin(tiltRad);
          if (zCam > 0.6) {
            const py = cy + (yCam / zCam) * focal;
            if (py >= horizonY && py <= h) {
              ctx.beginPath();
              ctx.moveTo(0, py);
              ctx.lineTo(w, py);
              ctx.stroke();
            }
          }
        }
        // Horizon glow line
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(0, horizonY);
        ctx.lineTo(w, horizonY);
        ctx.stroke();
      } else {
        // Subtle vignette on live camera so white/cyan AR HUD graphics pop even in bright Hong Kong daylight!
        const vig = ctx.createLinearGradient(0, 0, 0, h);
        vig.addColorStop(0, 'rgba(2, 6, 23, 0.42)');
        vig.addColorStop(0.22, 'rgba(2, 6, 23, 0)');
        vig.addColorStop(0.75, 'rgba(2, 6, 23, 0)');
        vig.addColorStop(1, 'rgba(2, 6, 23, 0.55)');
        ctx.fillStyle = vig;
        ctx.fillRect(0, 0, w, h);
      }

      // Project world East/North/Up meters (relative to user feet, eye height = 1.55m) to screen (sx, sy, zCam)
      const projectENU = (eastM: number, northM: number, upFromGroundM: number) => {
        const xCam = eastM * Math.cos(camYawRad) - northM * Math.sin(camYawRad);
        const zHoriz = eastM * Math.sin(camYawRad) + northM * Math.cos(camYawRad);
        const downFromEye = 1.55 - upFromGroundM;
        const yCam = downFromEye * Math.cos(tiltRad) + zHoriz * Math.sin(tiltRad);
        const zCam = zHoriz * Math.cos(tiltRad) - downFromEye * Math.sin(tiltRad);
        if (zCam <= 0.65) return null;
        return {
          x: cx + (xCam / zCam) * focal,
          y: cy + (yCam / zCam) * focal,
          z: zCam,
        };
      };

      if (curPos && curTarget) {
        const mLng = metersPerDegLng(curPos.lat);
        const toEN = (lat: number, lng: number): [number, number] => [
          (lng - curPos.lng) * mLng,
          (lat - curPos.lat) * METERS_PER_DEG_LAT,
        ];

        const samples = sampleFootpathAhead(
          curPos.lat,
          curPos.lng,
          curTarget.lat,
          curTarget.lng,
          curRoute?.coordinates,
          1.75,
          82,
        );

        // Next sidewalk waypoint (~5m ahead) for responsive street-corner & crosswalk turn guidance
        const immediateTarget =
          samples[2] ?? samples[1] ?? samples[0] ?? { lat: curTarget.lat, lng: curTarget.lng };
        const guideBrg = bearingDeg(curPos.lat, curPos.lng, immediateTarget.lat, immediateTarget.lng);
        const relTurn = relativeAngleDeg(guideBrg, camYawDeg);
        const isAligned = Math.abs(relTurn) <= 18;

        // 2. Subtle Pedestrian Sidewalk Corridor Envelope (`±0.54m` wide) beneath the Yellow Dotted Ground Line
        const ribbonHalfW = 0.54;
        const leftPts: { x: number; y: number; d: number }[] = [];
        const rightPts: { x: number; y: number; d: number }[] = [];

        for (let i = 0; i < samples.length; i += 2) {
          const s = samples[i];
          const [e, n] = toEN(s.lat, s.lng);
          const bRad = (s.segBearing * Math.PI) / 180;
          const rx = Math.cos(bRad) * ribbonHalfW;
          const ry = -Math.sin(bRad) * ribbonHalfW;
          const pL = projectENU(e - rx, n - ry, 0.02);
          const pR = projectENU(e + rx, n + ry, 0.02);
          if (pL && pR) {
            leftPts.push({ x: pL.x, y: pL.y, d: s.distAlong });
            rightPts.push({ x: pR.x, y: pR.y, d: s.distAlong });
          }
        }

        if (leftPts.length >= 2) {
          ctx.beginPath();
          ctx.moveTo(leftPts[0].x, leftPts[0].y);
          for (let i = 1; i < leftPts.length; i++) ctx.lineTo(leftPts[i].x, leftPts[i].y);
          for (let i = rightPts.length - 1; i >= 0; i--) ctx.lineTo(rightPts[i].x, rightPts[i].y);
          ctx.closePath();

          const nearY = Math.max(leftPts[0].y, rightPts[0].y);
          const farY = Math.min(leftPts[leftPts.length - 1].y, rightPts[rightPts.length - 1].y);
          const carpetGrad = ctx.createLinearGradient(0, nearY, 0, farY);
          carpetGrad.addColorStop(0, 'rgba(250, 204, 21, 0.19)');
          carpetGrad.addColorStop(0.6, 'rgba(250, 204, 21, 0.09)');
          carpetGrad.addColorStop(1, 'rgba(250, 204, 21, 0.01)');
          ctx.fillStyle = carpetGrad;
          ctx.fill();
        }

        // 3. SIGNATURE POKEGUIDE-STYLE YELLOW DOTTED LINE ON THE AR PEDESTRIAN GROUND!
        // Drawn far-to-near (painter's order) with dark contrast rim + glowing #facc15 yellow dot + #fef9c3 core
        const waveSlot = Math.floor((now / 95) % 8);
        for (let idx = samples.length - 1; idx >= 0; idx--) {
          const s = samples[idx];
          const [e, n] = toEN(s.lat, s.lng);
          const pt = projectENU(e, n, 0.05);
          if (!pt) continue;

          const fade = Math.max(0.22, 1 - s.distAlong / 86);
          const isPulseDot = idx % 8 === waveSlot || idx % 8 === (waveSlot + 1) % 8;
          // True 3D perspective ground-foreshortened dot size
          const baseRx = Math.min(14.5, Math.max(2.6, (focal * 0.19) / pt.z));
          const rx = isPulseDot ? baseRx * 1.18 : baseRx;
          const ry = Math.max(1.6, rx * 0.52);

          ctx.save();
          // High-contrast dark rim so yellow dots stay crystal clear on light HK concrete pavement in daylight
          ctx.beginPath();
          ctx.ellipse(pt.x, pt.y, rx + 1.8, ry + 1.2, 0, 0, Math.PI * 2);
          ctx.fillStyle = `rgba(15, 23, 42, ${(fade * 0.78).toFixed(2)})`;
          ctx.fill();

          // Glowing golden-yellow dot body
          ctx.beginPath();
          ctx.ellipse(pt.x, pt.y, rx, ry, 0, 0, Math.PI * 2);
          ctx.fillStyle = isPulseDot
            ? `rgba(254, 240, 138, ${Math.min(1, fade * 1.1).toFixed(2)})`
            : `rgba(250, 204, 21, ${fade.toFixed(2)})`;
          ctx.shadowColor = '#f59e0b';
          ctx.shadowBlur = isPulseDot ? 16 : 9;
          ctx.fill();

          // Bright center highlight dot
          ctx.shadowBlur = 0;
          ctx.beginPath();
          ctx.ellipse(pt.x, pt.y - ry * 0.1, rx * 0.45, ry * 0.45, 0, 0, Math.PI * 2);
          ctx.fillStyle = `rgba(255, 255, 255, ${(fade * 0.85).toFixed(2)})`;
          ctx.fill();
          ctx.restore();

          // Every 5th yellow dot (~8.7m), embed a sleek golden directional ground chevron (`❯`)
          if (idx % 5 === 2) {
            const bRad = (s.segBearing * Math.PI) / 180;
            const fx = Math.sin(bRad);
            const fy = Math.cos(bRad);
            const rvx = Math.cos(bRad);
            const rvy = -Math.sin(bRad);

            const tip = projectENU(e + fx * 0.65, n + fy * 0.65, 0.09);
            const wingL = projectENU(e - fx * 0.35 - rvx * 0.44, n - fy * 0.35 - rvy * 0.44, 0.09);
            const wingR = projectENU(e - fx * 0.35 + rvx * 0.44, n - fy * 0.35 + rvy * 0.44, 0.09);
            if (tip && wingL && wingR) {
              ctx.save();
              ctx.strokeStyle = `rgba(254, 249, 195, ${(fade * 0.95).toFixed(2)})`;
              ctx.lineWidth = Math.max(1.6, Math.min(3.5, (focal * 0.045) / pt.z));
              ctx.lineCap = 'round';
              ctx.lineJoin = 'round';
              ctx.beginPath();
              ctx.moveTo(wingL.x, wingL.y);
              ctx.lineTo(tip.x, tip.y);
              ctx.lineTo(wingR.x, wingR.y);
              ctx.stroke();
              ctx.restore();
            }
          }
        }

        // 3B. 3D AR TRAFFIC LIGHT & PEDESTRIAN STUDDED CROSSINGS ON THE STREET GROUND!
        const userAlong = samples[0]?.userAlongStart ?? 0;
        const crossings = curRoute?.crossings ?? [];
        for (const cr of crossings) {
          const dToCross = haversineMeters(curPos.lat, curPos.lng, cr.lat, cr.lng);
          // Only render crossings ahead along the route (or within 12m currently crossing) up to 95m
          if (cr.distanceFromStartMeters < userAlong - 12 || dToCross > 95) continue;

          const [ce, cn] = toEN(cr.lat, cr.lng);
          // Draw Hong Kong yellow road-crossing ground studs + zebra bar across the path
          const nearSample =
            samples.find((sp) => Math.abs(sp.distAlong - dToCross) < 6) ?? samples[0];
          const cBrgRad = ((nearSample?.segBearing ?? guideBrg) * Math.PI) / 180;
          const rvx = Math.cos(cBrgRad);
          const rvy = -Math.sin(cBrgRad);
          const fvx = Math.sin(cBrgRad);
          const fvy = Math.cos(cBrgRad);

          for (const sideOffset of [-0.75, -0.45, -0.15, 0.15, 0.45, 0.75]) {
            for (const rowOffset of [-0.7, 0.7]) {
              const stud = projectENU(
                ce + rvx * sideOffset + fvx * rowOffset,
                cn + rvy * sideOffset + fvy * rowOffset,
                0.06,
              );
              if (stud) {
                const sr = Math.min(5, Math.max(1.8, (focal * 0.08) / stud.z));
                ctx.fillStyle = '#fde047';
                ctx.strokeStyle = '#0f172a';
                ctx.lineWidth = 1;
                ctx.beginPath();
                ctx.arc(stud.x, stud.y, sr, 0, Math.PI * 2);
                ctx.fill();
                ctx.stroke();
              }
            }
          }

          // Floating 3D Traffic-Light Crossing Curb Badge (`🚦 交通燈過路處 · 16m`)
          const crossGround = projectENU(ce, cn, 0.08);
          const crossTop = projectENU(ce, cn, 2.35);
          if (crossTop && crossGround) {
            ctx.save();
            ctx.strokeStyle = 'rgba(250, 204, 21, 0.9)';
            ctx.lineWidth = 2;
            ctx.setLineDash([3, 3]);
            ctx.beginPath();
            ctx.moveTo(crossTop.x, crossTop.y + 12);
            ctx.lineTo(crossGround.x, crossGround.y);
            ctx.stroke();
            ctx.setLineDash([]);

            const label =
              cr.kind === 'footbridge'
                ? curLang === 'en'
                  ? `🌉 Footbridge · ${dToCross}m`
                  : `🌉 行人天橋 · ${dToCross}m`
                : cr.kind === 'subway'
                  ? curLang === 'en'
                    ? `🚇 Subway · ${dToCross}m`
                    : `🚇 行人隧道 · ${dToCross}m`
                  : curLang === 'en'
                    ? `🚦 Traffic Light · ${dToCross}m`
                    : `🚦 交通燈過路處 · ${dToCross}m${cr.audibleSignal ? ' 🔊' : ''}`;

            ctx.font = '800 11px Inter, "PingFang HK", "Noto Sans TC", sans-serif';
            const lw = ctx.measureText(label).width + 20;
            const lh = 26;
            const lx = Math.max(8, Math.min(w - lw - 8, crossTop.x - lw / 2));
            const ly = Math.max(132, Math.min(h - 210, crossTop.y - lh / 2));

            ctx.fillStyle = 'rgba(15, 23, 42, 0.93)';
            ctx.strokeStyle = '#facc15';
            ctx.lineWidth = 1.8;
            ctx.beginPath();
            ctx.roundRect(lx, ly, lw, lh, 13);
            ctx.fill();
            ctx.stroke();

            ctx.fillStyle = '#fef08a';
            ctx.fillText(label, lx + 10, ly + 17);
            ctx.restore();
          }
        }

        // 4. Draw Floating 3D Holographic Destination Beacon & Portal Card in the Sky Ahead!
        const realDist =
          curRoute?.distanceMeters ??
          haversineMeters(curPos.lat, curPos.lng, curTarget.lat, curTarget.lng);
        const [rawTe, rawTn] = toEN(curTarget.lat, curTarget.lng);
        const horizDist = Math.max(1, Math.hypot(rawTe, rawTn));
        // Clamp visual beacon projection distance to 16..46m so far stations stay clearly legible on horizon
        const clampedDist = Math.min(46, Math.max(14, horizDist));
        const scaleRatio = clampedDist / horizDist;
        const beaconE = rawTe * scaleRatio;
        const beaconN = rawTn * scaleRatio;

        const groundFoot = projectENU(beaconE, beaconN, 0);
        const pinCard = projectENU(beaconE, beaconN, 4.2 + clampedDist * 0.08);

        if (pinCard) {
          // Floating AR Destination Signboard Card
          const tName = pickLang(curLang, curTarget.nameTc, curTarget.nameSc, curTarget.nameEn);
          const distStr = formatDistance(realDist, curLang);
          const upcoming = etasRef.current
            .map((e) => e.minutes)
            .filter((m): m is number => m !== null)
            .sort((a, b) => a - b)[0];
          const etaSub =
            upcoming !== undefined
              ? curLang === 'en'
                ? ` · Next ${upcoming <= 0 ? 'Arr' : `${upcoming}m`}`
                : ` · 下班 ${upcoming <= 0 ? '即將到站' : `${upcoming}分`}`
              : '';
          const subLine = `${distStr}${etaSub}`;

          ctx.font = '800 13.5px Inter, "PingFang HK", "Noto Sans TC", sans-serif';
          const titleW = ctx.measureText(tName).width;
          ctx.font = '700 11px Inter, "PingFang HK", "Noto Sans TC", sans-serif';
          const subW = ctx.measureText(subLine).width;
          const cardW = Math.min(250, Math.max(132, Math.max(titleW, subW) + 34));
          const cardH = 54;
          const cardX = Math.max(10, Math.min(w - cardW - 10, pinCard.x - cardW / 2));
          const cardY = Math.max(110, Math.min(h - 235, pinCard.y - cardH / 2));
          const anchorX = cardX + cardW / 2;
          const dropBottomY = Math.min(h - 185, cardY + cardH + 36);
          const accentHex = MODE_META[curTarget.mode]?.hex || '#0ea5e9';

          // Crisp vertical laser anchor pillar & pulsing target ring directly beneath the floating AR card
          const beamGrad = ctx.createLinearGradient(0, cardY + cardH, 0, dropBottomY);
          beamGrad.addColorStop(0, 'rgba(56, 189, 248, 0.95)');
          beamGrad.addColorStop(1, 'rgba(16, 185, 129, 0.18)');
          ctx.strokeStyle = beamGrad;
          ctx.lineWidth = 2.5;
          ctx.beginPath();
          ctx.moveTo(anchorX, cardY + cardH);
          ctx.lineTo(anchorX, dropBottomY);
          ctx.stroke();

          const pulseR = 8 + ((now / 50) % 10);
          ctx.strokeStyle = 'rgba(52, 211, 153, 0.85)';
          ctx.lineWidth = 1.8;
          ctx.beginPath();
          ctx.ellipse(anchorX, dropBottomY, pulseR * 1.45, pulseR * 0.5, 0, 0, Math.PI * 2);
          ctx.stroke();

          ctx.save();
          ctx.shadowColor = 'rgba(2, 6, 23, 0.72)';
          ctx.shadowBlur = 18;
          ctx.fillStyle = 'rgba(9, 16, 32, 0.92)';
          ctx.beginPath();
          ctx.roundRect(cardX, cardY, cardW, cardH, 14);
          ctx.fill();

          ctx.lineWidth = 2;
          ctx.strokeStyle = isAligned ? '#34d399' : accentHex;
          ctx.stroke();

          // Mode color top accent pill bar
          ctx.fillStyle = accentHex;
          ctx.beginPath();
          ctx.roundRect(cardX + 10, cardY + 8, 6, cardH - 16, 3);
          ctx.fill();

          ctx.shadowBlur = 0;
          ctx.fillStyle = '#ffffff';
          ctx.font = '800 13.5px Inter, "PingFang HK", "Noto Sans TC", sans-serif';
          ctx.fillText(tName.slice(0, 16), cardX + 23, cardY + 24);

          ctx.fillStyle = '#fde047';
          ctx.font = '800 11.5px Inter, "PingFang HK", "Noto Sans TC", sans-serif';
          ctx.fillText(subLine, cardX + 23, cardY + 42);
          ctx.restore();
        }

        // 5. ALWAYS-VISIBLE 3D FLOATING AR DIRECTION ARROW + CURVED YELLOW LEAD-IN DOTS!
        // Ensures that even when holding the iPhone 90° vertically OR facing away from the footpath,
        // the user ALWAYS sees a crystal-clear 3D arrow and yellow dotted curve leading onto the sidewalk!
        if (Math.abs(relTurn) > 24) {
          const turnDir = relTurn > 0 ? 1 : -1;
          const startX = cx;
          const startY = Math.min(h - 215, h * 0.68);
          const endX = turnDir > 0 ? w - 34 : 34;
          const endY = Math.min(h - 285, h * 0.54);
          const ctrlX = cx + turnDir * (w * 0.22);
          const ctrlY = startY - 12;
          const arcPulse = Math.floor((now / 110) % 7);

          // Curved golden-yellow ground lead-in dots sweeping toward the off-screen pedestrian walkway
          for (let k = 0; k < 7; k++) {
            const t = k / 6;
            const omt = 1 - t;
            const ax = omt * omt * startX + 2 * omt * t * ctrlX + t * t * endX;
            const ay = omt * omt * startY + 2 * omt * t * ctrlY + t * t * endY;
            const isHi = k === arcPulse || k === (arcPulse + 1) % 7;
            const rx = (1 - t * 0.35) * (isHi ? 9.5 : 7.5);
            const ry = rx * 0.56;

            ctx.save();
            ctx.beginPath();
            ctx.ellipse(ax, ay, rx + 1.6, ry + 1.1, 0, 0, Math.PI * 2);
            ctx.fillStyle = 'rgba(15, 23, 42, 0.82)';
            ctx.fill();

            ctx.beginPath();
            ctx.ellipse(ax, ay, rx, ry, 0, 0, Math.PI * 2);
            ctx.fillStyle = isHi ? '#fef08a' : '#facc15';
            ctx.shadowColor = '#f59e0b';
            ctx.shadowBlur = 12;
            ctx.fill();
            ctx.restore();
          }
        }

        // Stereoscopic 3D Perspective Floating Guide Arrow (anchored in the lower-center street view)
        {
          const arrowCx = cx;
          const arrowCy = Math.min(h - 208, h * 0.67) + Math.sin(now / 280) * 3;
          const relRad = (relTurn * Math.PI) / 180;

          ctx.save();
          ctx.translate(arrowCx, arrowCy);
          // Ground shadow ellipse beneath floating 3D arrow
          ctx.fillStyle = 'rgba(2, 6, 23, 0.45)';
          ctx.beginPath();
          ctx.ellipse(0, 22, 26, 9, 0, 0, Math.PI * 2);
          ctx.fill();

          // Perspective-foreshortened 3D rotating compass plane
          ctx.scale(1, 0.62);
          ctx.rotate(relRad);

          // 3D extruded lower bevel of arrow
          ctx.save();
          ctx.translate(0, 6);
          ctx.beginPath();
          ctx.moveTo(0, -34);
          ctx.lineTo(24, 20);
          ctx.lineTo(0, 8);
          ctx.lineTo(-24, 20);
          ctx.closePath();
          ctx.fillStyle = isAligned ? '#047857' : '#b45309';
          ctx.fill();
          ctx.restore();

          // Crisp glowing top face of 3D arrow
          ctx.beginPath();
          ctx.moveTo(0, -34);
          ctx.lineTo(24, 20);
          ctx.lineTo(0, 8);
          ctx.lineTo(-24, 20);
          ctx.closePath();
          ctx.fillStyle = isAligned ? '#34d399' : '#facc15';
          ctx.shadowColor = isAligned ? '#10b981' : '#f59e0b';
          ctx.shadowBlur = 16;
          ctx.fill();
          ctx.lineWidth = 2.6;
          ctx.strokeStyle = '#ffffff';
          ctx.stroke();
          ctx.restore();

          // Compact direction action pill directly under the 3D floating arrow when off-axis
          if (Math.abs(relTurn) > 22) {
            const turnRight = relTurn > 0;
            const degAbs = Math.round(Math.abs(relTurn));
            const badgeTxt =
              curLang === 'en'
                ? turnRight
                  ? `Turn Right ${degAbs}° ▶`
                  : `◀ Turn Left ${degAbs}°`
                : degAbs >= 135
                  ? `請轉身 ${degAbs}° 對準黃色路線 ↻`
                  : turnRight
                    ? `請向右轉 ${degAbs}° 對準路線 ▶`
                    : `◀ 請向左轉 ${degAbs}° 對準路線`;

            ctx.save();
            ctx.font = '900 12px Inter, "PingFang HK", "Noto Sans TC", sans-serif';
            const tw = ctx.measureText(badgeTxt).width + 22;
            const bx = Math.max(10, Math.min(w - tw - 10, arrowCx - tw / 2));
            const by = arrowCy + 28;

            ctx.fillStyle = 'rgba(250, 204, 21, 0.96)';
            ctx.shadowColor = 'rgba(0,0,0,0.55)';
            ctx.shadowBlur = 12;
            ctx.beginPath();
            ctx.roundRect(bx, by, tw, 28, 14);
            ctx.fill();

            ctx.shadowBlur = 0;
            ctx.fillStyle = '#0f172a';
            ctx.fillText(badgeTxt, bx + 11, by + 18.5);
            ctx.restore();
          }
        }

        // 6. Mini Top-Down AR Radar Compass (bottom-right above control sheet — never overlapped by top banners!)
        const rSize = 38;
        const rxCenter = w - rSize - 14;
        const ryCenter = Math.max(220, h - 198);

        ctx.save();
        ctx.fillStyle = 'rgba(9, 15, 28, 0.82)';
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.5)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(rxCenter, ryCenter, rSize, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        // 58° Camera FOV cone pointing straight UP on radar
        ctx.fillStyle = isAligned ? 'rgba(16, 185, 129, 0.28)' : 'rgba(56, 189, 248, 0.25)';
        ctx.beginPath();
        ctx.moveTo(rxCenter, ryCenter);
        ctx.arc(
          rxCenter,
          ryCenter,
          rSize - 3,
          (-90 - 29) * (Math.PI / 180),
          (-90 + 29) * (Math.PI / 180),
        );
        ctx.closePath();
        ctx.fill();

        // Rotating North "N" indicator on radar rim
        const northAngle = (-90 - camYawDeg) * (Math.PI / 180);
        const nx = rxCenter + Math.cos(northAngle) * (rSize - 9);
        const ny = ryCenter + Math.sin(northAngle) * (rSize - 9);
        ctx.fillStyle = '#f87171';
        ctx.font = '900 9px Inter, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('N', nx, ny);

        // Yellow dotted footpath preview on Mini-Radar
        ctx.fillStyle = '#facc15';
        for (let ri = 0; ri < samples.length; ri += 4) {
          const sp = samples[ri];
          const sBrg = bearingDeg(curPos.lat, curPos.lng, sp.lat, sp.lng);
          const sRad = ((sBrg - camYawDeg - 90) * Math.PI) / 180;
          const sR = Math.min(rSize - 9, (sp.distAlong / 95) * (rSize - 9));
          ctx.beginPath();
          ctx.arc(rxCenter + Math.cos(sRad) * sR, ryCenter + Math.sin(sRad) * sR, 1.5, 0, Math.PI * 2);
          ctx.fill();
        }

        // Target dot on radar
        const targetBrg = bearingDeg(curPos.lat, curPos.lng, curTarget.lat, curTarget.lng);
        const tRelRad = ((targetBrg - camYawDeg - 90) * Math.PI) / 180;
        const dotR = Math.min(rSize - 8, Math.max(8, (realDist / 180) * (rSize - 8)));
        const tx = rxCenter + Math.cos(tRelRad) * dotR;
        const ty = ryCenter + Math.sin(tRelRad) * dotR;
        ctx.fillStyle = '#fde047';
        ctx.beginPath();
        ctx.arc(tx, ty, 4.5, 0, Math.PI * 2);
        ctx.fill();

        // User center dot
        ctx.fillStyle = '#38bdf8';
        ctx.beginPath();
        ctx.arc(rxCenter, ryCenter, 3.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      ctx.restore();
      rafId = requestAnimationFrame(render);
    };

    rafId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(rafId);
  }, [open]);

  // Touch / Mouse horizontal & vertical drag calibration on the AR viewport
  const handlePointerDown = (clientX: number, clientY: number) => {
    dragStartRef.current = {
      x: clientX,
      y: clientY,
      yaw: yawOffsetRef.current,
      tilt: tiltDegRef.current,
    };
  };

  const handlePointerMove = (clientX: number, clientY: number) => {
    if (!dragStartRef.current) return;
    const dx = clientX - dragStartRef.current.x;
    const dy = clientY - dragStartRef.current.y;
    yawOffsetRef.current = dragStartRef.current.yaw - dx * 0.35;
    if (!hasLiveSensorRef.current) {
      tiltDegRef.current = Math.max(-28, Math.min(-12.5, dragStartRef.current.tilt + dy * 0.12));
    }
    if (Math.abs(yawOffsetRef.current) >= 3 && !hasManualCalibration) {
      setHasManualCalibration(true);
    }
  };

  const handlePointerUp = () => {
    dragStartRef.current = null;
  };

  // Live HUD summary stats (recomputed only when GPS position or route changes — low frequency!)
  const hudStats = useMemo(() => {
    if (!target || !position) return null;
    const dist =
      walkRoute?.distanceMeters ??
      haversineMeters(position.lat, position.lng, target.lat, target.lng);
    // Barrier-free mode uses a relaxed 1.0 m/s elevator/ramp pace instead of 1.3 m/s
    const paceMps = barrierFree ? 1.0 : 1.3;
    const mins = barrierFree
      ? Math.max(1, Math.round(dist / (paceMps * 60)))
      : walkRoute?.durationMinutes ?? Math.max(1, Math.round(dist / 78));
    const brg = bearingDeg(position.lat, position.lng, target.lat, target.lng);
    const dirTxt = cardinalLabel(brg, lang);

    const upcoming = targetEtas
      .map((e) => e.minutes)
      .filter((m): m is number => m !== null)
      .sort((a, b) => a - b);

    let catchText: string | null = null;
    let catchTone = 'bg-emerald-500/20 text-emerald-300 border-emerald-400/40';
    if (upcoming.length > 0) {
      const first = upcoming[0];
      if (first >= mins + 1) {
        catchText =
          lang === 'en'
            ? `Next in ${first}m · Catchable!`
            : `下班車 ${first} 分鐘 · 時間充裕趕得上`;
      } else if (first >= mins - 1) {
        catchText =
          lang === 'en'
            ? `Next in ${first}m · Tight connection`
            : `下班車 ${first} 分鐘 · 加快腳步可趕上`;
        catchTone = 'bg-amber-500/20 text-amber-300 border-amber-400/40';
      } else if (upcoming[1] !== undefined) {
        catchText =
          lang === 'en'
            ? `Catch following service in ${upcoming[1]}m`
            : `建議乘搭下一班（${upcoming[1]} 分鐘後到站）`;
        catchTone = 'bg-sky-500/20 text-sky-200 border-sky-400/40';
      }
    }

    // Pokeguide-style MTR Exit & Concourse efficiency hint when heading to/from MTR or HK landmark
    let mtrTip: string | null = null;
    if (placeHint?.nearestMtrNameTc) {
      const mtrName = lang === 'en' ? placeHint.nearestMtrNameEn : placeHint.nearestMtrNameTc;
      const exitRefTxt = placeHint.nearestExitRef
        ? lang === 'en'
          ? ` Exit ${placeHint.nearestExitRef}${placeHint.nearestExitAccessible ? '♿' : ''}`
          : ` ${placeHint.nearestExitRef} 出口${placeHint.nearestExitAccessible ? '♿' : ''}`
        : '';
      const exitLmTxt =
        lang === 'en'
          ? placeHint.nearestExitLandmarkEn
            ? ` (${placeHint.nearestExitLandmarkEn})`
            : ''
          : placeHint.nearestExitLandmarkTc
            ? `（${placeHint.nearestExitLandmarkTc}）`
            : '';
      const distTxt =
        placeHint.nearestMtrDistMeters !== undefined
          ? lang === 'en'
            ? ` · ${placeHint.nearestMtrDistMeters}m`
            : ` · 約 ${placeHint.nearestMtrDistMeters}m`
          : '';
      mtrTip = barrierFree
        ? lang === 'en'
          ? `Nearest MTR: ${mtrName}${exitRefTxt}${exitLmTxt}${distTxt} · Step-Free mode active (follow ♿ Lift & ramp crossings).`
          : `港鐵出口指引：${mtrName}站${exitRefTxt}${exitLmTxt}${distTxt} · 已開啟 ♿ 無障礙步速估算，請留意升降機及斜道過路處。`
        : lang === 'en'
          ? `Nearest MTR: ${mtrName}${exitRefTxt}${exitLmTxt}${distTxt} — follow the glowing yellow AR sidewalk dots straight to the entrance.`
          : `港鐵出口指引：${mtrName}站${exitRefTxt}${exitLmTxt}${distTxt} · 請跟隨地面黃色虛線與箭咀直達。`;
    } else if (target.mode === 'MTR') {
      const approachDir = cardinalLabel((brg + 180) % 360, lang);
      mtrTip = barrierFree
        ? lang === 'en'
          ? `Barrier-Free Tip: Approach ${target.nameEn} from the ${approachDir} entrance & follow ♿ Lift signs to concourse.`
          : `無障礙港鐵提示：您正由車站${approachDir}方接近，進站請留意地面 ♿ 升降機入口直達大堂及月台。`
        : lang === 'en'
          ? `Pokeguide MTR Tip: Enter via the nearest ${approachDir}-side station exit & board mid-platform escalators for fastest transfer.`
          : `港鐵進站捷徑提示：建議使用朝${approachDir}方向的最近地面出入口進站，落月台後可選近扶手電梯車卡方便轉乘。`;
    }

    // Next upcoming Pedestrian Traffic-Light / Footbridge / Subway Crossing alert along the sidewalk
    let nextCrossingBanner: string | null = null;
    const allCrossings = walkRoute?.crossings ?? [];
    if (allCrossings.length > 0) {
      const upcomingCrossings = allCrossings
        .map((c) => ({
          ...c,
          distNow: haversineMeters(position.lat, position.lng, c.lat, c.lng),
        }))
        .sort((a, b) => a.distanceFromStartMeters - b.distanceFromStartMeters);

      const nextCr = upcomingCrossings.find((c) => c.distNow <= 120) ?? upcomingCrossings[0];
      if (nextCr && nextCr.distNow <= 160) {
        const roadPart = nextCr.roadName ? `（${nextCr.roadName}）` : '';
        const soundPart = nextCr.audibleSignal
          ? lang === 'en'
            ? ' · 🔊 Audible Signal'
            : ' · 🔊 電子發聲燈'
          : '';
        if (nextCr.kind === 'footbridge') {
          nextCrossingBanner =
            lang === 'en'
              ? `🌉 Footbridge ${nextCr.distNow}m ahead${roadPart}`
              : `🌉 前方 ${nextCr.distNow}m 行人天橋${roadPart} · 請沿黃色虛線登橋`;
        } else if (nextCr.kind === 'subway') {
          nextCrossingBanner =
            lang === 'en'
              ? `🚇 Pedestrian Subway ${nextCr.distNow}m ahead${roadPart}`
              : `🚇 前方 ${nextCr.distNow}m 行人隧道${roadPart} · 請沿黃色虛線進入`;
        } else {
          nextCrossingBanner =
            lang === 'en'
              ? `🚦 Traffic Light Crossing ${nextCr.distNow}m ahead${roadPart}${soundPart} (${allCrossings.length} total)`
              : `🚦 前方 ${nextCr.distNow}m 交通燈行人過路處${roadPart}${soundPart} · 請按綠公仔過路（全程 ${allCrossings.length} 個過路處）`;
        }
      }
    }

    return { dist, mins, brg, dirTxt, catchText, catchTone, mtrTip, nextCrossingBanner };
  }, [target, position, walkRoute, targetEtas, barrierFree, lang, placeHint]);

  if (!open || !target) return null;

  const targetName = pickLang(lang, target.nameTc, target.nameSc, target.nameEn);
  const nextStepInstruction =
    walkRoute?.steps[0]?.instruction ||
    (hudStats
      ? lang === 'en'
        ? `Follow AR arrows ${hudStats.dirTxt} toward ${targetName}`
        : `請跟隨地面 AR 箭咀往${hudStats.dirTxt}方步行前往 ${targetName}`
      : '');

  return (
    <div className="fixed inset-0 z-[1500] bg-slate-950 text-white overflow-hidden select-none flex flex-col">
      {/* LIVE REAR CAMERA VIDEO STREAM */}
      <video
        ref={videoRef}
        playsInline
        muted
        autoPlay
        className={`absolute inset-0 w-full h-full object-cover transition-opacity duration-300 ${
          cameraMode === 'live' ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
      />

      {/* 60FPS 3D PERSPECTIVE AR FOOTPATH & BEACON OVERLAY CANVAS */}
      <canvas
        ref={canvasRef}
        onMouseDown={(e) => handlePointerDown(e.clientX, e.clientY)}
        onMouseMove={(e) => handlePointerMove(e.clientX, e.clientY)}
        onMouseUp={handlePointerUp}
        onMouseLeave={handlePointerUp}
        onTouchStart={(e) => {
          const t = e.touches[0];
          if (t) handlePointerDown(t.clientX, t.clientY);
        }}
        onTouchMove={(e) => {
          const t = e.touches[0];
          if (t) handlePointerMove(t.clientX, t.clientY);
        }}
        onTouchEnd={handlePointerUp}
        className="absolute inset-0 w-full h-full z-10 touch-none cursor-grab active:cursor-grabbing"
      />

      {/* TOP POKEGUIDE-STYLE AR STREET TURN & MTR SMART TIP HUD */}
      <div className="relative z-20 px-3 pt-safe pb-2 space-y-2 pointer-events-none">
        <div className="flex items-start justify-between gap-2">
          {/* Primary Next-Turn Signboard */}
          <div className="pointer-events-auto flex-1 min-w-0 rounded-2xl bg-slate-950/88 backdrop-blur-xl border border-emerald-400/45 shadow-2xl px-3.5 py-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-400/35 text-[10px] font-black tracking-wide">
                <Sparkles className="w-3 h-3" />
                <span>{lang === 'en' ? 'AR LIVE GUIDE' : 'AR 實景步行導航'}</span>
              </span>

              <span
                className={`inline-flex items-center gap-1 text-[10px] font-bold ${
                  compassActive && northCalibrated ? 'text-emerald-300' : 'text-sky-300'
                }`}
              >
                <Compass className="w-3 h-3" />
                <span>
                  {compassActive
                    ? northCalibrated
                      ? lang === 'en'
                        ? isVerticalPoseUI
                          ? '3D Vertical Gyro Locked'
                          : '3D Compass Calibrated'
                        : isVerticalPoseUI
                          ? '3D 垂直防飄移已鎖定'
                          : '3D 指南針已精準校北'
                      : lang === 'en'
                        ? 'Tilt flat 1s to lock North'
                        : '稍微放平 1 秒可自動鎖北'
                    : lang === 'en'
                      ? 'Swipe to align'
                      : '可左右滑動對齊街道'}
                </span>
              </span>
            </div>

            <div className="mt-1.5 flex items-center gap-2">
              {placeHint ? (
                <Building2 className="w-4 h-4 text-emerald-400 shrink-0" />
              ) : (
                <VehicleSideIcon
                  mode={target.mode}
                  accentColor={MODE_META[target.mode]?.hex}
                  width={22}
                  height={13}
                />
              )}
              <div className="text-sm font-black text-white truncate">{targetName}</div>
            </div>

            {nextStepInstruction && (
              <div className="mt-1 text-xs font-bold text-emerald-300 leading-snug">
                ↳ {nextStepInstruction}
              </div>
            )}
          </div>

          {/* Close AR Button */}
          <button
            type="button"
            onClick={onClose}
            className="pointer-events-auto w-11 h-11 rounded-2xl bg-slate-950/90 hover:bg-rose-600 active:bg-rose-600 text-white border border-white/20 shadow-2xl flex items-center justify-center shrink-0 cursor-pointer touch-manipulation transition"
            title="關閉 AR 實景導航"
            aria-label="關閉 AR 實景導航"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Pedestrian Traffic-Light / Crosswalk Alert Banner */}
        {hudStats?.nextCrossingBanner && (
          <div className="pointer-events-auto rounded-xl bg-amber-950/90 backdrop-blur-md border border-yellow-400/55 px-3 py-2 text-[11px] text-yellow-200 font-bold leading-relaxed shadow-lg">
            {hudStats.nextCrossingBanner}
          </div>
        )}

        {/* Pokeguide-style MTR Exit / Optimal Concourse & Barrier-Free Smart Tip */}
        {hudStats?.mtrTip && (
          <div className="pointer-events-auto rounded-xl bg-indigo-950/88 backdrop-blur-md border border-indigo-400/40 px-3 py-2 text-[11px] text-indigo-100 font-semibold leading-relaxed shadow-lg">
            🚇 {hudStats.mtrTip}
          </div>
        )}

        {/* iOS 13+ One-Tap Gyroscope / Compass Unlock Prompt */}
        {needsIosCompassPerm && (
          <button
            type="button"
            onClick={() => void handleRequestIosCompass()}
            className="pointer-events-auto w-full py-2 px-3 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-black text-xs shadow-xl flex items-center justify-center gap-2 cursor-pointer touch-manipulation"
          >
            <Compass className="w-4 h-4" />
            <span>
              {lang === 'en'
                ? 'Tap to Enable iPhone 3D Compass & AR Gyroscope'
                : '點擊啟用 iPhone 實時 3D 指南針與鏡頭方向感應'}
            </span>
          </button>
        )}

        {/* Waiting for GPS fix banner (with 1-tap network location fallback) */}
        {!position && (
          <div className="pointer-events-auto rounded-xl bg-slate-900/92 border border-sky-400/40 px-3 py-2.5 flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-sky-200 flex items-center gap-2">
              <LocateFixed className="w-4 h-4 animate-spin text-sky-400 shrink-0" />
              <span>
                {lang === 'en' ? 'Acquiring GPS position...' : '正在取得實時 GPS 位置...'}
              </span>
            </span>
            <button
              type="button"
              onClick={onUseIpFallback}
              className="px-2.5 py-1 rounded-lg bg-sky-500 text-slate-950 text-[11px] font-extrabold shrink-0 cursor-pointer"
            >
              {lang === 'en' ? 'Quick Locate' : '快速網絡定位'}
            </button>
          </div>
        )}

        {cameraHint && (
          <div className="rounded-lg bg-slate-900/75 border border-white/10 px-2.5 py-1 text-[10.5px] text-slate-300 inline-block">
            {cameraHint}
          </div>
        )}
      </div>

      {/* SPACER */}
      <div className="flex-1 pointer-events-none" />

      {/* BOTTOM TELEMETRY, ACCESSIBILITY, VOICE & CAMERA CONTROLS */}
      <div className="relative z-20 px-3 pb-safe pt-2 space-y-2 pointer-events-none">
        {hasManualCalibration && (
          <div className="flex justify-center">
            <button
              type="button"
              onClick={() => {
                yawOffsetRef.current = 0;
                setHasManualCalibration(false);
              }}
              className="pointer-events-auto inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-slate-900/90 border border-sky-400/40 text-[11px] font-bold text-sky-200 shadow-lg cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              <span>{lang === 'en' ? 'Reset Compass Alignment' : '重設手動視角校準'}</span>
            </button>
          </div>
        )}

        <div className="pointer-events-auto rounded-2xl bg-slate-950/90 backdrop-blur-xl border border-white/15 shadow-2xl p-3 space-y-2.5">
          {/* Distance, Walking Minutes & Next Transit Catchability */}
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-baseline gap-2">
              <span className="text-2xl font-black text-amber-300 tabular-nums leading-none">
                {hudStats ? formatDistance(hudStats.dist, lang) : '--'}
              </span>
              <span className="text-xs font-bold text-slate-300 flex items-center gap-1">
                <Footprints className="w-3.5 h-3.5 text-sky-400" />
                <span>
                  {hudStats
                    ? lang === 'en'
                      ? `~${hudStats.mins} min walk`
                      : `約 ${hudStats.mins} 分鐘步行`
                    : getModeLabel(target.mode, lang)}
                </span>
              </span>
            </div>

            {hudStats?.catchText && (
              <span className={`px-2.5 py-0.5 rounded-full text-[10.5px] font-extrabold border ${hudStats.catchTone}`}>
                {hudStats.catchText}
              </span>
            )}
          </div>

          {/* Action Toggles Row: Barrier-Free, Voice Guidance, Live Camera / 3D Virtual, Return to 3D Map */}
          <div className="grid grid-cols-4 gap-1.5">
            <button
              type="button"
              onClick={() => setBarrierFree((v) => !v)}
              className={`py-2 px-2 rounded-xl text-[10.5px] font-extrabold flex flex-col items-center justify-center gap-1 border transition cursor-pointer touch-manipulation ${
                barrierFree
                  ? 'bg-sky-500 text-slate-950 border-sky-300'
                  : 'bg-white/10 text-slate-200 border-white/10 hover:bg-white/15'
              }`}
            >
              <Accessibility className="w-4 h-4" />
              <span>{lang === 'en' ? 'Step-Free' : '無障礙優先'}</span>
            </button>

            <button
              type="button"
              onClick={() => setVoiceEnabled((v) => !v)}
              className={`py-2 px-2 rounded-xl text-[10.5px] font-extrabold flex flex-col items-center justify-center gap-1 border transition cursor-pointer touch-manipulation ${
                voiceEnabled
                  ? 'bg-emerald-500 text-slate-950 border-emerald-300'
                  : 'bg-white/10 text-slate-200 border-white/10 hover:bg-white/15'
              }`}
            >
              {voiceEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
              <span>{lang === 'en' ? 'Voice' : '語音導航'}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                if (cameraMode === 'live') {
                  if (streamRef.current) {
                    streamRef.current.getTracks().forEach((t) => t.stop());
                    streamRef.current = null;
                  }
                  setCameraMode('virtual');
                } else {
                  void startCamera();
                }
              }}
              className={`py-2 px-2 rounded-xl text-[10.5px] font-extrabold flex flex-col items-center justify-center gap-1 border transition cursor-pointer touch-manipulation ${
                cameraMode === 'live'
                  ? 'bg-indigo-600 text-white border-indigo-400'
                  : 'bg-white/10 text-slate-200 border-white/10 hover:bg-white/15'
              }`}
            >
              {cameraMode === 'live' ? <Camera className="w-4 h-4" /> : <CameraOff className="w-4 h-4" />}
              <span>{cameraMode === 'live' ? (lang === 'en' ? 'Live Cam' : '實景鏡頭') : lang === 'en' ? '3D Virtual' : '虛擬實景'}</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              className="py-2 px-2 rounded-xl text-[10.5px] font-extrabold flex flex-col items-center justify-center gap-1 bg-rose-600/90 hover:bg-rose-500 text-white border border-rose-400/50 transition cursor-pointer touch-manipulation"
            >
              <X className="w-4 h-4" />
              <span>{lang === 'en' ? 'Exit AR' : '返回地圖'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
