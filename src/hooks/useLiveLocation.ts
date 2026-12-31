import { useCallback, useEffect, useRef, useState } from 'react';
import type { HeadingSourceType, LiveUserPosition, LocationSourceType } from '../../shared/types';
import { api } from '../services/api';
import { bearingDeg, haversineMeters, smoothAngleDeg } from '../utils/geo';
import { createFusedOrientationTracker, getScreenOrientationDeg } from '../utils/orientation3d';

interface DeviceOrientationEventWithWebkit extends DeviceOrientationEvent {
  webkitCompassHeading?: number;
  webkitCompassAccuracy?: number;
}

interface DeviceOrientationStatic {
  requestPermission?: () => Promise<'granted' | 'denied'>;
}

function classifyGeoSource(accuracyMeters: number, highAccuracyRequested: boolean): LocationSourceType {
  if (accuracyMeters <= 30) return 'gps';
  if (accuracyMeters <= 250 || highAccuracyRequested) return 'wifi-cellular';
  return 'wifi-cellular';
}

function getScreenOrientationAngle(): number {
  if (typeof window === 'undefined') return 0;
  const angle = window.screen?.orientation?.angle;
  if (typeof angle === 'number') return angle;
  const legacy = (window as Window & { orientation?: number }).orientation;
  return typeof legacy === 'number' ? legacy : 0;
}

export function useLiveLocation() {
  const [position, setPosition] = useState<LiveUserPosition | null>(null);
  const [isTracking, setIsTracking] = useState(false);
  const [isLocating, setIsLocating] = useState(false);
  const [followMe, setFollowMe] = useState(true);
  const [compassState, setCompassState] = useState<'idle' | 'active' | 'denied' | 'unsupported'>('idle');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const watchIdRef = useRef<number | null>(null);
  const lastRawPosRef = useRef<{ lat: number; lng: number } | null>(null);
  const headingRef = useRef<number | null>(null);
  const headingSourceRef = useRef<HeadingSourceType>('none');
  const compassActiveRef = useRef(false);
  const fallbackAttemptedRef = useRef(false);
  const orientationCleanupRef = useRef<(() => void) | null>(null);
  const trackingSessionRef = useRef(0);
  const lastCommittedHeadingRef = useRef<number | null>(null);
  const lastHeadingEmitTsRef = useRef(0);
  const lastPosEmitTsRef = useRef(0);
  const orientationTrackerRef = useRef(createFusedOrientationTracker());

  const applyHeadingUpdate = useCallback((rawDeg: number, source: HeadingSourceType, sessionId: number) => {
    if (sessionId !== trackingSessionRef.current) return;
    const smoothed = smoothAngleDeg(headingRef.current, rawDeg, source === 'compass' ? 0.25 : 0.45);
    headingRef.current = smoothed;
    headingSourceRef.current = source;

    // Throttle React state updates on iOS Safari (deviceorientation fires at 60Hz!)
    // Prevents freezing touch events (closing GPS bar / dragging bottom sheet) on iPhone.
    const now = Date.now();
    const rounded = Math.round(smoothed) % 360;
    const prevCommitted = lastCommittedHeadingRef.current;
    const delta =
      prevCommitted === null
        ? 360
        : Math.abs((((rounded - prevCommitted) % 360) + 540) % 360 - 180);

    if (prevCommitted !== null && (delta < 3 || now - lastHeadingEmitTsRef.current < 350)) {
      return;
    }

    lastCommittedHeadingRef.current = rounded;
    lastHeadingEmitTsRef.current = now;
    setPosition((prev) =>
      prev
        ? prev.headingDeg === rounded && prev.headingSource === source
          ? prev
          : {
              ...prev,
              headingDeg: rounded,
              headingSource: source,
            }
        : prev,
    );
  }, []);

  const attachCompassListeners = useCallback((sessionId: number) => {
    if (orientationCleanupRef.current) {
      orientationCleanupRef.current();
      orientationCleanupRef.current = null;
    }

    if (typeof window === 'undefined' || !('DeviceOrientationEvent' in window)) {
      setCompassState('unsupported');
      return;
    }

    let receivedEvent = false;
    const handleOrientation = (ev: Event) => {
      if (sessionId !== trackingSessionRef.current) return;
      const e = ev as DeviceOrientationEventWithWebkit;
      const fused = orientationTrackerRef.current.updateFromOrientationEvent(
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
        receivedEvent = true;
        if (!compassActiveRef.current) {
          compassActiveRef.current = true;
          setCompassState('active');
        }
        applyHeadingUpdate(fused.headingDeg, 'compass', sessionId);
      }
    };

    const hasAbsolute = 'ondeviceorientationabsolute' in window;
    if (hasAbsolute) {
      window.addEventListener('deviceorientationabsolute', handleOrientation, true);
    }
    window.addEventListener('deviceorientation', handleOrientation, true);

    const checkTimer = window.setTimeout(() => {
      if (!receivedEvent && sessionId === trackingSessionRef.current) {
        setCompassState('unsupported');
      }
    }, 3500);

    orientationCleanupRef.current = () => {
      window.clearTimeout(checkTimer);
      if (hasAbsolute) {
        window.removeEventListener('deviceorientationabsolute', handleOrientation, true);
      }
      window.removeEventListener('deviceorientation', handleOrientation, true);
      compassActiveRef.current = false;
    };
  }, [applyHeadingUpdate]);

  const requestCompassPermission = useCallback(async (explicitSessionId?: number) => {
    const sessionId = explicitSessionId ?? trackingSessionRef.current;
    if (typeof window === 'undefined' || !('DeviceOrientationEvent' in window)) {
      setCompassState('unsupported');
      return false;
    }
    const DO = DeviceOrientationEvent as unknown as DeviceOrientationStatic;
    if (typeof DO.requestPermission === 'function') {
      try {
        const res = await DO.requestPermission();
        if (sessionId !== trackingSessionRef.current) return false;
        if (res !== 'granted') {
          setCompassState('denied');
          return false;
        }
      } catch {
        if (sessionId === trackingSessionRef.current) setCompassState('denied');
        return false;
      }
    }
    if (sessionId !== trackingSessionRef.current) return false;
    attachCompassListeners(sessionId);
    return true;
  }, [attachCompassListeners]);

  const stopTracking = useCallback(() => {
    // Bump session id immediately so any in-flight GPS/compass callbacks are ignored forever
    trackingSessionRef.current += 1;
    if (watchIdRef.current !== null && 'geolocation' in navigator) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
    if (orientationCleanupRef.current) {
      orientationCleanupRef.current();
      orientationCleanupRef.current = null;
    }
    setPosition(null);
    setFollowMe(false);
    lastRawPosRef.current = null;
    headingRef.current = null;
    lastCommittedHeadingRef.current = null;
    headingSourceRef.current = 'none';
    orientationTrackerRef.current.reset();
    setIsTracking(false);
    setIsLocating(false);
    setCompassState('idle');
    setErrorMsg(null);
  }, []);

  const startWatch = useCallback(
    (highAccuracy: boolean, sessionId: number, onFirstFix?: (pos: LiveUserPosition) => void) => {
      if (sessionId !== trackingSessionRef.current) return;
      if (!('geolocation' in navigator)) {
        setIsLocating(false);
        setErrorMsg('此瀏覽器不支援 Geolocation API，已改用網絡估算或手動點選地圖位置。');
        return;
      }

      if (watchIdRef.current !== null) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }

      let firedFirst = false;

      watchIdRef.current = navigator.geolocation.watchPosition(
        (geo) => {
          if (sessionId !== trackingSessionRef.current) return;
          const lat = geo.coords.latitude;
          const lng = geo.coords.longitude;
          const acc = Math.round(geo.coords.accuracy || 50);
          const speed = typeof geo.coords.speed === 'number' && geo.coords.speed >= 0 ? geo.coords.speed : null;

          // Throttle redundant noisy GPS fixes when stationary
          const now = Date.now();
          const movedFromLast = lastRawPosRef.current
            ? haversineMeters(lastRawPosRef.current.lat, lastRawPosRef.current.lng, lat, lng)
            : Infinity;
          if (firedFirst && movedFromLast < 2.5 && now - lastPosEmitTsRef.current < 1200) {
            return;
          }

          // Feed live GPS fix into 3D orientation fusion to auto-correct urban magnetic bias while walking
          orientationTrackerRef.current.updateFromGpsFix(lat, lng, acc, speed);

          // Compute motion heading from GPS coords.heading OR position delta if hardware compass isn't active
          if (!compassActiveRef.current) {
            if (
              typeof geo.coords.heading === 'number' &&
              Number.isFinite(geo.coords.heading) &&
              (speed === null || speed > 0.35)
            ) {
              headingRef.current = smoothAngleDeg(headingRef.current, geo.coords.heading, 0.45);
              headingSourceRef.current = 'gps-motion';
            } else if (lastRawPosRef.current && movedFromLast >= 5) {
              const brg = bearingDeg(lastRawPosRef.current.lat, lastRawPosRef.current.lng, lat, lng);
              headingRef.current = smoothAngleDeg(headingRef.current, brg, 0.5);
              headingSourceRef.current = 'gps-motion';
            }
          }

          lastRawPosRef.current = { lat, lng };
          lastPosEmitTsRef.current = now;

          const roundedHeading = headingRef.current !== null ? Math.round(headingRef.current) % 360 : null;
          lastCommittedHeadingRef.current = roundedHeading;

          const nextPos: LiveUserPosition = {
            lat,
            lng,
            accuracyMeters: acc,
            speedMps: speed,
            headingDeg: roundedHeading,
            headingSource: headingSourceRef.current,
            locationSource: classifyGeoSource(acc, highAccuracy),
            timestamp: geo.timestamp || now,
          };

          setPosition(nextPos);
          setIsLocating(false);
          setIsTracking(true);
          setErrorMsg(null);

          if (!firedFirst) {
            firedFirst = true;
            onFirstFix?.(nextPos);
          }
        },
        (err) => {
          if (sessionId !== trackingSessionRef.current) return;
          // If high-accuracy GPS timed out / unavailable (common indoors or on desktop), auto-fallback to Wi-Fi/Cellular network mode!
          if (highAccuracy && !fallbackAttemptedRef.current && err.code !== err.PERMISSION_DENIED) {
            fallbackAttemptedRef.current = true;
            startWatch(false, sessionId, onFirstFix);
            return;
          }

          setIsLocating(false);
          if (err.code === err.PERMISSION_DENIED) {
            setErrorMsg('定位權限未授權，請在手機或瀏覽器設定中允許定位（亦可點擊「網絡/手動定位」）。');
            setIsTracking(false);
          } else {
            setErrorMsg('無法取得 GPS/Wi-Fi 精準定位，您可以切換至「網絡定位」或在地圖點擊設為目前位置。');
          }
        },
        {
          enableHighAccuracy: highAccuracy,
          maximumAge: highAccuracy ? 2500 : 10000,
          timeout: highAccuracy ? 10000 : 12000,
        },
      );
    },
    [],
  );

  const startTracking = useCallback(
    async (onFirstFix?: (pos: LiveUserPosition) => void) => {
      trackingSessionRef.current += 1;
      const sessionId = trackingSessionRef.current;
      setIsLocating(true);
      setErrorMsg(null);
      setFollowMe(true);
      fallbackAttemptedRef.current = false;

      // Must call iOS DeviceOrientation permission inside direct click handler
      void requestCompassPermission(sessionId);
      startWatch(true, sessionId, onFirstFix);
    },
    [requestCompassPermission, startWatch],
  );

  const useIpFallback = useCallback(async (onFix?: (pos: LiveUserPosition) => void) => {
    setIsLocating(true);
    setErrorMsg(null);
    try {
      const res = await api.getIpLocationFallback();
      const nextPos: LiveUserPosition = {
        lat: res.lat,
        lng: res.lng,
        accuracyMeters: res.accuracyMeters,
        speedMps: null,
        headingDeg: headingRef.current !== null ? Math.round(headingRef.current) : null,
        headingSource: headingSourceRef.current,
        locationSource: 'network-ip',
        timestamp: Date.now(),
      };
      setPosition(nextPos);
      setIsTracking(true);
      onFix?.(nextPos);
    } catch {
      setErrorMsg('網絡定位暫時無法使用，請在地圖點擊設定目前位置。');
    } finally {
      setIsLocating(false);
    }
  }, []);

  const setManualPosition = useCallback(
    (lat: number, lng: number, optionalHeading?: number | null) => {
      if (typeof optionalHeading === 'number' && Number.isFinite(optionalHeading)) {
        headingRef.current = ((optionalHeading % 360) + 360) % 360;
        headingSourceRef.current = 'compass';
      } else if (lastRawPosRef.current) {
        const d = haversineMeters(lastRawPosRef.current.lat, lastRawPosRef.current.lng, lat, lng);
        if (d >= 4) {
          headingRef.current = bearingDeg(lastRawPosRef.current.lat, lastRawPosRef.current.lng, lat, lng);
          headingSourceRef.current = 'gps-motion';
        }
      }
      lastRawPosRef.current = { lat, lng };
      const nextPos: LiveUserPosition = {
        lat,
        lng,
        accuracyMeters: 15,
        speedMps: null,
        headingDeg: headingRef.current !== null ? Math.round(headingRef.current) : null,
        headingSource: headingSourceRef.current,
        locationSource: 'manual-pin',
        timestamp: Date.now(),
      };
      setPosition(nextPos);
      setIsTracking(true);
      setErrorMsg(null);
      return nextPos;
    },
    [],
  );

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      if (watchIdRef.current !== null && 'geolocation' in navigator) {
        navigator.geolocation.clearWatch(watchIdRef.current);
      }
      if (orientationCleanupRef.current) {
        orientationCleanupRef.current();
      }
    };
  }, []);

  return {
    position,
    isTracking,
    isLocating,
    followMe,
    setFollowMe,
    compassState,
    errorMsg,
    startTracking,
    stopTracking,
    requestCompassPermission,
    useIpFallback,
    setManualPosition,
  };
}
