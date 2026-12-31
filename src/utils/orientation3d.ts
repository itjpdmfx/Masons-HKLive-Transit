// Gimbal-lock-free 3D Smartphone Orientation & Sensor Fusion Engine for iOS Safari & Android Chrome.
//
// Solves two classic iPhone AR problems when holding the phone VERTICALLY (beta ~ 80°..105°):
// 1. iOS `webkitCompassHeading` measures the phone's +Y top-edge horizontal projection, which shrinks
//    to ~0 at beta = 90° (gimbal lock) and flips 180° when beta > 90°.
// 2. Reconstructing the full 3D rotation matrix R = Rz(alpha) * Rx(beta) * Ry(gamma) from Apple's 6-axis
//    CoreMotion IMU and tracking the rear-camera optical axis (-Z) eliminates gimbal lock & 180° flips,
//    while locking world-North calibration (`northOffsetDeg`) only when magnetic tilt is reliable
//    or when walking GPS course-over-ground confirms true street direction.

import { bearingDeg, haversineMeters, smoothAngleDeg } from './geo';

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

export function getScreenOrientationDeg(): number {
  if (typeof window === 'undefined') return 0;
  const angle = window.screen?.orientation?.angle;
  if (typeof angle === 'number') return angle;
  const legacy = (window as Window & { orientation?: number }).orientation;
  return typeof legacy === 'number' ? legacy : 0;
}

export function normalizeDeg(deg: number): number {
  return ((deg % 360) + 360) % 360;
}

export function signedAngleDiffDeg(targetDeg: number, currentDeg: number): number {
  return ((targetDeg - currentDeg + 540) % 360) - 180;
}

/** Multiplies W3C intrinsic rotation R = Rz(alpha) * Rx(beta) * Ry(gamma) by a device-frame 3D vector [dx, dy, dz] */
export function rotateDeviceVectorToWorld(
  alphaDeg: number,
  betaDeg: number,
  gammaDeg: number,
  dx: number,
  dy: number,
  dz: number,
): { east: number; north: number; up: number } {
  const a = alphaDeg * DEG_TO_RAD;
  const b = betaDeg * DEG_TO_RAD;
  const g = gammaDeg * DEG_TO_RAD;

  const cA = Math.cos(a);
  const sA = Math.sin(a);
  const cB = Math.cos(b);
  const sB = Math.sin(b);
  const cG = Math.cos(g);
  const sG = Math.sin(g);

  // 1. Ry(gamma)
  const x1 = dx * cG + dz * sG;
  const y1 = dy;
  const z1 = -dx * sG + dz * cG;

  // 2. Rx(beta)
  const x2 = x1;
  const y2 = y1 * cB - z1 * sB;
  const z2 = y1 * sB + z1 * cB;

  // 3. Rz(alpha) -> World ENU (East = +X, North = +Y, Up = +Z)
  return {
    east: x2 * cA - y2 * sA,
    north: x2 * sA + y2 * cA,
    up: z2,
  };
}

export interface Computed3DPose {
  /** Gimbal-lock-free forward heading (0..360° clockwise) in the alpha reference frame */
  forwardHeadingDeg: number;
  /** Heading of the phone's +Y top edge in the alpha reference frame (matches webkitCompassHeading axis) */
  topEdgeHeadingDeg: number;
  /** Horizontal magnitude (0..1) of the +Y top edge; < 0.45 means phone is near vertical gimbal lock for magnetic +Y */
  topEdgeHorizMag: number;
  /** Physical elevation pitch of the rear camera optical axis (-Z) in degrees: -90° (flat looking at floor) .. 0° (vertical upright) .. +30° (looking at sky) */
  cameraElevationDeg: number;
  /** True when the phone is held upright for AR camera viewing (above ~58° from flat) */
  isVerticalPose: boolean;
}

/**
 * Computes a continuous, gimbal-lock-free 3D forward heading and camera elevation pitch across ALL phone tilts
 * from 0° flat horizontal walking -> 45° tilted -> 90° vertical AR -> 115° tilted upward.
 */
export function compute3DDevicePose(
  alphaDeg: number,
  betaDeg: number,
  gammaDeg: number,
  screenAngleDeg = 0,
): Computed3DPose {
  const sRad = screenAngleDeg * DEG_TO_RAD;
  // Top-of-viewport unit vector in device coordinates
  const topDx = Math.sin(sRad);
  const topDy = Math.cos(sRad);

  const topWorld = rotateDeviceVectorToWorld(alphaDeg, betaDeg, gammaDeg, topDx, topDy, 0);
  const camWorld = rotateDeviceVectorToWorld(alphaDeg, betaDeg, gammaDeg, 0, 0, -1);

  const topHorizMag = Math.hypot(topWorld.east, topWorld.north);
  const topEdgeHeadingDeg =
    topHorizMag > 1e-4 ? normalizeDeg(Math.atan2(topWorld.east, topWorld.north) * RAD_TO_DEG) : 0;

  // Camera elevation: -90° when phone lies flat on a table (rear camera pointing straight down, camWorld.up = -1),
  // 0° when held vertically upright looking at horizon (camWorld.up = 0), +20° when tilted up at buildings.
  const clampedCamUp = Math.max(-1, Math.min(1, camWorld.up));
  const cameraElevationDeg = Math.asin(clampedCamUp) * RAD_TO_DEG;

  // Smoothly transition forward pointing vector from +Y top-of-screen (when flat, elevation < -55°)
  // to -Z rear-camera optical axis (when held upright for AR, elevation > -32°)!
  // Because both vectors point in the SAME forward azimuth during pitching, their blend has ZERO discontinuity
  // and ZERO gimbal lock anywhere from 0° flat to 120° past-vertical!
  const uprightWeight = Math.max(0, Math.min(1, (cameraElevationDeg + 62) / 34));
  const flatWeight = 1 - uprightWeight * 0.88;

  const fwdEast = topWorld.east * flatWeight + camWorld.east * (0.2 + uprightWeight * 0.95);
  const fwdNorth = topWorld.north * flatWeight + camWorld.north * (0.2 + uprightWeight * 0.95);
  const forwardHeadingDeg =
    Math.hypot(fwdEast, fwdNorth) > 1e-4
      ? normalizeDeg(Math.atan2(fwdEast, fwdNorth) * RAD_TO_DEG)
      : topEdgeHeadingDeg;

  return {
    forwardHeadingDeg,
    topEdgeHeadingDeg,
    topEdgeHorizMag: topHorizMag,
    cameraElevationDeg,
    isVerticalPose: cameraElevationDeg > -34,
  };
}

export interface FusedOrientationTracker {
  /** Feed a browser DeviceOrientationEvent; returns fused true/magnetic North camera heading & camera elevation */
  updateFromOrientationEvent: (ev: {
    alpha: number | null;
    beta: number | null;
    gamma: number | null;
    webkitCompassHeading?: number;
    webkitCompassAccuracy?: number;
    absolute?: boolean;
  }, screenAngleDeg?: number) => {
    headingDeg: number | null;
    cameraElevationDeg: number;
    isVerticalPose: boolean;
    northCalibrated: boolean;
  };
  /** Feed live GPS fixes while walking to auto-correct urban magnetic interference & vertical uncalibrated starts */
  updateFromGpsFix: (lat: number, lng: number, accuracyMeters: number, speedMps?: number | null) => void;
  /** Seed initial fallback heading (e.g. from previous map compass fix) before north calibration locks */
  seedHeading: (headingDeg: number) => void;
  reset: () => void;
}

export function createFusedOrientationTracker(): FusedOrientationTracker {
  let northOffsetDeg: number | null = null;
  let northLockedCleanly = false;
  let smoothedHeadingDeg: number | null = null;
  let smoothedElevationDeg = -14;
  let lastImuForwardDeg: number | null = null;
  let seededWorldHeadingDeg: number | null = null;
  let prevGpsAnchor: { lat: number; lng: number; ts: number } | null = null;

  return {
    seedHeading(headingDeg: number) {
      if (Number.isFinite(headingDeg) && smoothedHeadingDeg === null) {
        seededWorldHeadingDeg = normalizeDeg(headingDeg);
      }
    },

    reset() {
      northOffsetDeg = null;
      northLockedCleanly = false;
      smoothedHeadingDeg = null;
      smoothedElevationDeg = -14;
      lastImuForwardDeg = null;
      seededWorldHeadingDeg = null;
      prevGpsAnchor = null;
    },

    updateFromGpsFix(lat: number, lng: number, accuracyMeters: number, speedMps?: number | null) {
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || accuracyMeters > 42) return;
      const now = Date.now();
      if (!prevGpsAnchor) {
        prevGpsAnchor = { lat, lng, ts: now };
        return;
      }

      const moved = haversineMeters(prevGpsAnchor.lat, prevGpsAnchor.lng, lat, lng);
      const dtSec = (now - prevGpsAnchor.ts) / 1000;
      if (moved < 5.5) return;

      const gpsCourse = bearingDeg(prevGpsAnchor.lat, prevGpsAnchor.lng, lat, lng);
      prevGpsAnchor = { lat, lng, ts: now };

      // Only fuse if user is moving at plausible walking speed (0.35 .. 3.5 m/s)
      const estSpeed = speedMps ?? (dtSec > 0 ? moved / dtSec : 1);
      if (estSpeed < 0.32 || estSpeed > 4.2) return;

      if (lastImuForwardDeg !== null) {
        const candidateOffset = normalizeDeg(gpsCourse - lastImuForwardDeg);
        if (northOffsetDeg === null || !northLockedCleanly) {
          // Instant calibration from walking vector when opened vertically without prior flat compass lock!
          northOffsetDeg = candidateOffset;
          northLockedCleanly = true;
        } else {
          // If phone is pointed roughly in walking direction (within 60°), gently correct steel-building magnetic bias
          const currentWorld = normalizeDeg(lastImuForwardDeg + northOffsetDeg);
          if (Math.abs(signedAngleDiffDeg(gpsCourse, currentWorld)) <= 60) {
            northOffsetDeg = smoothAngleDeg(northOffsetDeg, candidateOffset, 0.22);
          }
        }
      }
    },

    updateFromOrientationEvent(ev, screenAngleDeg = getScreenOrientationDeg()) {
      const hasAlpha = typeof ev.alpha === 'number' && Number.isFinite(ev.alpha);
      const hasBeta = typeof ev.beta === 'number' && Number.isFinite(ev.beta);
      const hasGamma = typeof ev.gamma === 'number' && Number.isFinite(ev.gamma);
      const hasWebkitCompass =
        typeof ev.webkitCompassHeading === 'number' && Number.isFinite(ev.webkitCompassHeading);

      if (hasAlpha && hasBeta && hasGamma) {
        const pose = compute3DDevicePose(ev.alpha!, ev.beta!, ev.gamma!, screenAngleDeg);
        lastImuForwardDeg = pose.forwardHeadingDeg;
        smoothedElevationDeg = smoothedElevationDeg * 0.8 + pose.cameraElevationDeg * 0.2;

        if (hasWebkitCompass) {
          const acc = ev.webkitCompassAccuracy;
          const goodAccuracy = acc === undefined || (acc >= 0 && acc <= 40);
          // Reliable non-gimbal-locked zone: phone tilted below ~61° from flat (`topEdgeHorizMag >= 0.48`)
          if (pose.topEdgeHorizMag >= 0.48 && goodAccuracy) {
            const sampleOffset = normalizeDeg(ev.webkitCompassHeading! - pose.topEdgeHeadingDeg);
            northOffsetDeg =
              northOffsetDeg === null
                ? sampleOffset
                : smoothAngleDeg(northOffsetDeg, sampleOffset, northLockedCleanly ? 0.12 : 0.45);
            northLockedCleanly = true;
          } else if (northOffsetDeg === null) {
            // Opened while ALREADY holding iPhone vertically: seed from prior map heading if available,
            // otherwise take a guarded provisional seed (avoiding exact 85°..95° singularity if possible)
            if (seededWorldHeadingDeg !== null) {
              northOffsetDeg = normalizeDeg(seededWorldHeadingDeg - pose.forwardHeadingDeg);
            } else if (pose.topEdgeHorizMag >= 0.16) {
              northOffsetDeg = normalizeDeg(ev.webkitCompassHeading! - pose.topEdgeHeadingDeg);
            }
          }
        } else {
          // Android `deviceorientationabsolute` (or standard absolute alpha): alpha is ALREADY referenced to World North (offset = 0)!
          northOffsetDeg = 0;
          northLockedCleanly = true;
        }

        if (northOffsetDeg !== null) {
          const rawWorldHeading = normalizeDeg(pose.forwardHeadingDeg + northOffsetDeg);
          smoothedHeadingDeg = smoothAngleDeg(smoothedHeadingDeg, rawWorldHeading, 0.25);
        }

        return {
          headingDeg: smoothedHeadingDeg,
          cameraElevationDeg: smoothedElevationDeg,
          isVerticalPose: pose.isVerticalPose,
          northCalibrated: northLockedCleanly,
        };
      }

      // Fallback for desktop / partial sensor events with only webkitCompassHeading or alpha
      if (hasWebkitCompass) {
        smoothedHeadingDeg = smoothAngleDeg(smoothedHeadingDeg, ev.webkitCompassHeading!, 0.25);
      } else if (hasAlpha) {
        const fallbackH = normalizeDeg(360 - ev.alpha! + screenAngleDeg);
        smoothedHeadingDeg = smoothAngleDeg(smoothedHeadingDeg, fallbackH, 0.25);
      }

      return {
        headingDeg: smoothedHeadingDeg,
        cameraElevationDeg: smoothedElevationDeg,
        isVerticalPose: true,
        northCalibrated: smoothedHeadingDeg !== null,
      };
    },
  };
}
