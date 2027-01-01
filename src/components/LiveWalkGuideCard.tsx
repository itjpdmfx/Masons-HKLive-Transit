import {
  Camera,
  Compass,
  Crosshair,
  Footprints,
  LocateFixed,
  MapPin,
  Navigation,
  Radio,
  Wifi,
  X,
} from 'lucide-react';
import type {
  EtaItem,
  Language,
  LiveUserPosition,
  UnifiedStop,
  WalkRouteResponse,
} from '../../shared/types';
import { pickLang } from '../i18n';
import {
  bearingDeg,
  cardinalLabel,
  estimateWalkMinutes,
  formatDistance,
  haversineMeters,
  relativeAngleDeg,
  relativeTurnLabel,
} from '../utils/geo';

interface LiveWalkGuideCardProps {
  lang: Language;
  isDesktop: boolean;
  sidebarOffsetLeft?: number;
  uiMode?: 'classic' | 'touch';
  position: LiveUserPosition | null;
  isTracking: boolean;
  isLocating: boolean;
  followMe: boolean;
  compassState: 'idle' | 'active' | 'denied' | 'unsupported';
  errorMsg: string | null;
  pickLocationMode: boolean;
  walkTarget: UnifiedStop | null;
  walkRoute: WalkRouteResponse | null;
  targetEtas: EtaItem[];
  onToggleFollow: () => void;
  onRefreshNearby: () => void;
  onRequestCompass: () => void;
  onUseIpFallback: () => void;
  onTogglePickMode: () => void;
  onOpenArGuide: () => void;
  onStopWalk: () => void;
  onStopTracking: () => void;
}

export function LiveWalkGuideCard({
  lang,
  isDesktop,
  sidebarOffsetLeft = 442,
  uiMode = 'classic',
  position,
  isTracking,
  isLocating,
  followMe,
  compassState,
  errorMsg,
  pickLocationMode,
  walkTarget,
  walkRoute,
  targetEtas,
  onToggleFollow,
  onRefreshNearby,
  onRequestCompass,
  onUseIpFallback,
  onTogglePickMode,
  onOpenArGuide,
  onStopWalk,
  onStopTracking,
}: LiveWalkGuideCardProps) {
  if (!position && !isTracking && !isLocating && !errorMsg && !pickLocationMode) {
    return null;
  }

  // Compute live distance, bearing, and relative arrow angle to target stop
  const liveDistMeters =
    position && walkTarget
      ? walkRoute?.distanceMeters ?? haversineMeters(position.lat, position.lng, walkTarget.lat, walkTarget.lng)
      : null;

  const liveWalkMins =
    walkRoute?.durationMinutes ?? (liveDistMeters !== null ? estimateWalkMinutes(liveDistMeters) : null);

  const absBearing =
    position && walkTarget
      ? bearingDeg(position.lat, position.lng, walkTarget.lat, walkTarget.lng)
      : null;

  const hasHeading = position?.headingDeg !== null && position?.headingDeg !== undefined;
  const relAngle =
    absBearing !== null && hasHeading ? relativeAngleDeg(absBearing, position!.headingDeg!) : null;

  // Determine whether user can catch the next arriving bus / MTR train!
  const upcomingEtas = targetEtas
    .map((e) => e.minutes)
    .filter((m): m is number => m !== null)
    .sort((a, b) => a - b);

  let catchBadge: { text: string; tone: string } | null = null;
  if (liveWalkMins !== null && upcomingEtas.length > 0) {
    const first = upcomingEtas[0];
    const second = upcomingEtas[1];
    if (first >= liveWalkMins + 2) {
      catchBadge = {
        text:
          lang === 'en'
            ? `Catchable! +${first - liveWalkMins}m buffer`
            : `趕得上！尚餘 ${first - liveWalkMins} 分鐘緩衝`,
        tone: 'bg-emerald-500/20 text-emerald-300 border-emerald-400/40',
      };
    } else if (first >= liveWalkMins - 1) {
      catchBadge = {
        text: lang === 'en' ? 'Hurry — tight connection' : '加快腳步，剛好趕上此班',
        tone: 'bg-amber-500/20 text-amber-300 border-amber-400/40',
      };
    } else if (second !== undefined && second >= liveWalkMins) {
      catchBadge = {
        text:
          lang === 'en'
            ? `Aim for next (${second}m)`
            : `這班太趕，下班 ${second} 分鐘後較鬆動`,
        tone: 'bg-sky-500/20 text-sky-200 border-sky-400/40',
      };
    }
  }

  const sourceBadge = (() => {
    if (!position) return { label: '定位中...', color: 'text-sky-300', icon: <LocateFixed className="w-3 h-3 animate-spin" /> };
    switch (position.locationSource) {
      case 'gps':
        return {
          label: `GPS ±${position.accuracyMeters}m`,
          color: 'text-emerald-300',
          icon: <Radio className="w-3 h-3" />,
        };
      case 'wifi-cellular':
        return {
          label: `Wi-Fi / 流動數據 ±${position.accuracyMeters}m`,
          color: 'text-sky-300',
          icon: <Wifi className="w-3 h-3" />,
        };
      case 'network-ip':
        return {
          label: '網絡粗略定位',
          color: 'text-amber-300',
          icon: <Wifi className="w-3 h-3" />,
        };
      case 'manual-pin':
        return {
          label: '手動設定位置',
          color: 'text-violet-300',
          icon: <MapPin className="w-3 h-3" />,
        };
    }
  })();

  return (
    <div
      style={
        !isDesktop
          ? {
              top: uiMode === 'touch' ? 'calc(var(--mobile-subbar-top) + 136px)' : 'var(--mobile-hud-top)',
              transform: 'translateZ(0)',
            }
          : {
              left: `${Math.max(16, sidebarOffsetLeft)}px`,
              maxWidth: `min(390px, calc(100vw - ${Math.max(16, sidebarOffsetLeft) + (uiMode === 'touch' ? 84 : 24)}px))`,
              transform: 'translateZ(0)',
            }
      }
      className={`fixed z-[890] pointer-events-auto transition-all duration-300 ${
        isDesktop
          ? 'bottom-5 w-[390px]'
          : uiMode === 'touch'
            ? 'left-3 right-[68px]'
            : 'left-3 right-3'
      }`}
    >
      <div className="rounded-2xl bg-slate-900/95 text-white backdrop-blur-xl shadow-2xl border border-sky-400/30 overflow-hidden">
        {/* Top GPS & Compass Telemetry Bar */}
        <div className="px-3 py-2 flex items-center justify-between gap-2 bg-white/5 border-b border-white/10">
          <div className="flex items-center gap-2 min-w-0 flex-wrap">
            <span className={`inline-flex items-center gap-1 text-[11px] font-bold ${sourceBadge.color}`}>
              {sourceBadge.icon}
              <span>{sourceBadge.label}</span>
            </span>

            {hasHeading ? (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-sky-500/20 text-sky-200 text-[10.5px] font-bold tabular-nums">
                <Compass className="w-3 h-3" />
                <span>
                  {cardinalLabel(position!.headingDeg!, lang)} {position!.headingDeg}°
                </span>
              </span>
            ) : (
              compassState !== 'active' &&
              position && (
                <button
                  type="button"
                  onClick={onRequestCompass}
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-white/10 hover:bg-white/20 text-[10px] font-bold text-slate-200 cursor-pointer"
                >
                  <Compass className="w-3 h-3" />
                  <span>啟用指南針</span>
                </button>
              )
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {position && (
              <button
                type="button"
                onClick={onToggleFollow}
                className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold transition cursor-pointer touch-manipulation ${
                  followMe ? 'bg-sky-500 text-slate-950' : 'bg-white/10 text-slate-200 hover:bg-white/20 active:bg-white/25'
                }`}
              >
                {followMe ? '跟隨中' : '居中'}
              </button>
            )}

            <button
              type="button"
              onClick={onTogglePickMode}
              className={`w-8 h-8 flex items-center justify-center rounded-lg text-[10px] font-bold transition cursor-pointer touch-manipulation ${
                pickLocationMode
                  ? 'bg-violet-500 text-white'
                  : 'bg-white/10 text-slate-200 hover:bg-white/20 active:bg-white/25'
              }`}
              title="在地圖點選設定我的位置 (桌面版適用)"
              aria-label="在地圖點選設定位置"
            >
              <Crosshair className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onStopTracking();
              }}
              className="w-8 h-8 flex items-center justify-center rounded-lg bg-white/15 text-white hover:bg-rose-500/80 active:bg-rose-500 cursor-pointer touch-manipulation transition"
              title="關閉實時定位"
              aria-label="關閉實時定位"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Manual Map Pick Hint */}
        {pickLocationMode && (
          <div className="px-3 py-2 bg-violet-600/30 border-b border-violet-400/30 text-[11px] text-violet-100 font-semibold flex items-center justify-between gap-2">
            <span>👆 請直接點擊地圖任意位置，設為您目前的起點位置</span>
            <button
              type="button"
              onClick={onTogglePickMode}
              className="px-2 py-0.5 rounded bg-white/15 text-[10px] font-bold cursor-pointer shrink-0"
            >
              取消
            </button>
          </div>
        )}

        {/* Error & Fallback Actions (e.g. Desktop without GPS) */}
        {errorMsg && (
          <div className="px-3 py-2.5 space-y-2">
            <p className="text-[11px] text-amber-200 leading-relaxed">{errorMsg}</p>
            <div className="flex items-center gap-1.5 flex-wrap">
              <button
                type="button"
                onClick={onUseIpFallback}
                className="px-2.5 py-1 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 text-[11px] font-extrabold cursor-pointer"
              >
                使用網絡定位
              </button>
              <button
                type="button"
                onClick={onTogglePickMode}
                className="px-2.5 py-1 rounded-lg bg-violet-500 hover:bg-violet-400 text-white text-[11px] font-bold cursor-pointer"
              >
                在地圖點選位置
              </button>
            </div>
          </div>
        )}

        {/* Active Walking Guidance to Target Bus Stop / MTR Station / Boarding Stop */}
        {position && walkTarget && liveDistMeters !== null && (
          <div className="p-3 space-y-2">
            <div className="flex items-center gap-3">
              {/* Live Rotating Compass / Direction Arrow */}
              <div className="w-12 h-12 rounded-2xl bg-sky-500/20 border border-sky-400/40 flex flex-col items-center justify-center shrink-0 relative">
                <Navigation
                  className="w-6 h-6 text-sky-300 transition-transform duration-200"
                  style={{
                    transform: `rotate(${relAngle !== null ? relAngle : absBearing ?? 0}deg)`,
                  }}
                />
                <span className="text-[8.5px] font-bold text-sky-200 mt-0.5 tabular-nums">
                  {absBearing !== null ? `${cardinalLabel(absBearing, lang)}` : ''}
                </span>
              </div>

              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10.5px] font-bold text-sky-300 flex items-center gap-1">
                    <Footprints className="w-3 h-3" />
                    <span>前往上車位置</span>
                  </span>
                  <button
                    type="button"
                    onClick={onStopWalk}
                    className="text-[10px] font-semibold text-slate-400 hover:text-white cursor-pointer"
                  >
                    結束步行導航
                  </button>
                </div>

                <div className="text-sm font-extrabold text-white truncate mt-0.5">
                  {pickLang(lang, walkTarget.nameTc, walkTarget.nameSc, walkTarget.nameEn)}
                </div>

                <div className="mt-1 flex items-center gap-2 text-xs font-bold tabular-nums flex-wrap">
                  <span className="text-amber-300">{formatDistance(liveDistMeters, lang)}</span>
                  <span className="text-slate-500">•</span>
                  <span className="text-white">約 {liveWalkMins} 分鐘步行</span>
                  {relAngle !== null ? (
                    <>
                      <span className="text-slate-500">•</span>
                      <span className="text-sky-300">{relativeTurnLabel(relAngle, lang)}</span>
                    </>
                  ) : absBearing !== null ? (
                    <>
                      <span className="text-slate-500">•</span>
                      <span className="text-sky-300">
                        往{cardinalLabel(absBearing, lang)}方 ({absBearing}°)
                      </span>
                    </>
                  ) : null}
                </div>
              </div>
            </div>

            {/* Catch-the-bus / train live comparison + Next footpath instruction */}
            {(catchBadge || walkRoute?.steps[0]) && (
              <div className="flex items-center justify-between gap-2 flex-wrap pt-1.5 border-t border-white/10">
                {walkRoute?.steps[0] && (
                  <span className="text-[11px] text-slate-300 truncate max-w-[60%]">
                    ↳ {walkRoute.steps[0].instruction}
                  </span>
                )}
                {catchBadge && (
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10.5px] font-bold border ${catchBadge.tone}`}
                  >
                    {catchBadge.text}
                  </span>
                )}
              </div>
            )}

            {/* Pokeguide-style 1-Tap Fullscreen Live Camera AR Guide Launcher */}
            <div className="pt-1">
              <button
                type="button"
                onClick={onOpenArGuide}
                className="w-full py-2 px-3 rounded-xl bg-gradient-to-r from-emerald-400 via-teal-400 to-sky-400 hover:from-emerald-300 hover:to-sky-300 text-slate-950 font-black text-xs shadow-lg flex items-center justify-center gap-2 cursor-pointer touch-manipulation transition"
              >
                <Camera className="w-4 h-4 shrink-0" />
                <span>
                  {lang === 'en'
                    ? 'Launch AR Live Camera Walking Guide'
                    : '開啟 AR 實景鏡頭步行導航（Pokeguide 模式）'}
                </span>
              </button>
            </div>
          </div>
        )}

        {/* Compact Idle Tracking Footer when tracking is ON but no walk target chosen yet */}
        {position && !walkTarget && !errorMsg && (
          <div className="px-3 py-2 flex items-center justify-between gap-2 text-[11px]">
            <span className="text-slate-300 truncate">
              實時定位已啟用 · 點選任意車站可步行導航至上車點
            </span>
            <button
              type="button"
              onClick={onRefreshNearby}
              className="px-2.5 py-1 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 font-extrabold shrink-0 cursor-pointer"
            >
              附近巴士/港鐵
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
