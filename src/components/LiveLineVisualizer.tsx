import { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ArrowRight,
  Bus,
  Clock,
  Flag,
  Gauge,
  Loader2,
  Ship,
  TrainFront,
} from 'lucide-react';
import type {
  EtaItem,
  Language,
  RouteDetailResponse,
  RouteLiveDynamicsResponse,
  TrafficLevel,
  UnifiedStop,
} from '../../shared/types';
import { pickLang } from '../i18n';
import { VehicleSideIcon } from './VehicleSideIcon';

interface LiveLineVisualizerProps {
  lang: Language;
  routeDetail: RouteDetailResponse;
  routeDynamics: RouteLiveDynamicsResponse | null;
  isLoadingDynamics: boolean;
  showDynamicRouteTraffic: boolean;
  onToggleDynamicRouteTraffic: () => void;
  selectedStop: UnifiedStop | null;
  destinationStop: UnifiedStop | null;
  onSelectStop: (stop: UnifiedStop) => void;
  onSelectDestinationStop: (stop: UnifiedStop | null) => void;
  activeEtas: EtaItem[];
}

const LEVEL_STYLES: Record<
  TrafficLevel,
  { hex: string; pill: string; labelTc: string; labelSc: string; labelEn: string }
> = {
  smooth: {
    hex: '#10b981',
    pill: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
    labelTc: '暢順',
    labelSc: '畅顺',
    labelEn: 'Smooth',
  },
  moderate: {
    hex: '#f59e0b',
    pill: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30',
    labelTc: '緩慢',
    labelSc: '缓慢',
    labelEn: 'Slow',
  },
  congested: {
    hex: '#ef4444',
    pill: 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30',
    labelTc: '擠塞',
    labelSc: '挤塞',
    labelEn: 'Congested',
  },
};

function VehicleGlyph({
  mode,
  accentColor,
}: {
  mode: RouteDetailResponse['route']['mode'];
  accentColor?: string;
}) {
  return <VehicleSideIcon mode={mode} accentColor={accentColor} width={18} height={11} />;
}

export function LiveLineVisualizer({
  lang,
  routeDetail,
  routeDynamics,
  isLoadingDynamics,
  showDynamicRouteTraffic,
  onToggleDynamicRouteTraffic,
  selectedStop,
  destinationStop,
  onSelectStop,
  onSelectDestinationStop,
  activeEtas,
}: LiveLineVisualizerProps) {
  // 1-second smooth client progress ticker for live vehicle animations along the visual line
  const [elapsedSec, setElapsedSec] = useState(0);

  useEffect(() => {
    setElapsedSec(0);
    if (!routeDynamics) return;
    const timer = window.setInterval(() => {
      setElapsedSec((prev) => Math.min(prev + 1, 25));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [routeDynamics?.generatedAt, routeDynamics?.routeId]);

  const { stops, route } = routeDetail;

  const fromIdx = useMemo(() => {
    if (!selectedStop) return 0;
    const idx = stops.findIndex((s) => s.stopId === selectedStop.stopId && s.mode === selectedStop.mode);
    return idx >= 0 ? idx : 0;
  }, [stops, selectedStop]);

  const toIdx = useMemo(() => {
    if (destinationStop) {
      const idx = stops.findIndex(
        (s) => s.stopId === destinationStop.stopId && s.mode === destinationStop.mode,
      );
      if (idx >= 0) return idx;
    }
    // Default suggested destination: ~5 stops ahead or terminus
    return Math.min(stops.length - 1, fromIdx === stops.length - 1 ? 0 : Math.min(stops.length - 1, fromIdx + 5));
  }, [stops, destinationStop, fromIdx]);

  // Compute live dynamic journey time between fromIdx and toIdx using real segment traffic!
  const journeyStats = useMemo(() => {
    if (!routeDynamics || routeDynamics.segments.length === 0 || fromIdx === toIdx) return null;
    const start = Math.min(fromIdx, toIdx);
    const end = Math.max(fromIdx, toIdx);
    const spanSegs = routeDynamics.segments.slice(start, end);
    const rideMin = spanSegs.reduce((s, seg) => s + seg.estimatedMinutes, 0);
    const baseRideMin = spanSegs.reduce((s, seg) => s + seg.baseMinutes, 0);
    const delayMin = Math.max(0, rideMin - baseRideMin);
    const avgKmh =
      spanSegs.length > 0
        ? Math.round(spanSegs.reduce((s, seg) => s + seg.speedKmh, 0) / spanSegs.length)
        : routeDynamics.avgSpeedKmh;

    // Pick next matching vehicle wait time from activeEtas (respecting MTR UP/DOWN direction!)
    let candidateEtas = activeEtas.filter((e) => e.minutes !== null);
    if (route.mode === 'MTR') {
      const wantDir = toIdx > fromIdx ? 'UP' : 'DOWN';
      const dirFiltered = candidateEtas.filter((e) => e.direction === wantDir);
      if (dirFiltered.length > 0) candidateEtas = dirFiltered;
    }
    candidateEtas.sort((a, b) => (a.minutes ?? 99) - (b.minutes ?? 99));
    const waitMin = candidateEtas[0]?.minutes ?? null;
    const totalMin = Math.round((waitMin ?? 0) + rideMin);

    const arrivalDate = new Date(Date.now() + totalMin * 60 * 1000);
    const arrivalClock = arrivalDate.toLocaleTimeString('zh-HK', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      timeZone: 'Asia/Hong_Kong',
    });

    const worstStatus: TrafficLevel = spanSegs.some((s) => s.status === 'congested')
      ? 'congested'
      : spanSegs.some((s) => s.status === 'moderate')
        ? 'moderate'
        : 'smooth';

    return {
      stopCount: end - start,
      waitMin,
      rideMin: Math.max(1, Math.round(rideMin)),
      delayMin: Number(delayMin.toFixed(1)),
      totalMin,
      arrivalClock,
      avgKmh,
      worstStatus,
      spanMin: start,
      spanMax: end,
    };
  }, [routeDynamics, fromIdx, toIdx, activeEtas, route.mode]);

  // Normalized cumulative stop positions (0..100%) proportional to segment distance
  const stopPositionsPct = useMemo(() => {
    if (!routeDynamics || routeDynamics.segments.length === 0) {
      return stops.map((_, i) => (stops.length > 1 ? (i / (stops.length - 1)) * 100 : 0));
    }
    const cum: number[] = [0];
    for (const seg of routeDynamics.segments) {
      cum.push(cum[cum.length - 1] + seg.distanceMeters);
    }
    const total = Math.max(1, cum[cum.length - 1]);
    return cum.map((d) => (d / total) * 100);
  }, [routeDynamics, stops]);

  const statusMeta = routeDynamics ? LEVEL_STYLES[routeDynamics.overallStatus] : LEVEL_STYLES.smooth;
  const statusLabel = pickLang(lang, statusMeta.labelTc, statusMeta.labelSc, statusMeta.labelEn);
  const isTwoWayMtr = route.mode === 'MTR';

  const forwardVehicles = (routeDynamics?.vehicles ?? []).filter((v) => v.direction === 'FORWARD');
  const reverseVehicles = (routeDynamics?.vehicles ?? []).filter((v) => v.direction === 'REVERSE');

  // Minimum diagram width so stops stay legible and horizontally scrollable on long bus routes
  const trackWidthPx = Math.max(320, stops.length * (stops.length > 18 ? 34 : 42));

  // De-overlap horizontal stop labels by minimum pixel spacing (prioritizing From, To, Start, End)
  const visibleLabelIndices = useMemo(() => {
    const minGapPx = 50;
    const chosen: number[] = [];
    const priority = [fromIdx, toIdx, 0, stops.length - 1].filter(
      (i, pos, arr) => i >= 0 && i < stops.length && arr.indexOf(i) === pos,
    );

    const canPlace = (idx: number) => {
      const x = ((stopPositionsPct[idx] ?? 0) / 100) * trackWidthPx;
      return chosen.every((c) => Math.abs(((stopPositionsPct[c] ?? 0) / 100) * trackWidthPx - x) >= minGapPx);
    };

    for (const idx of priority) {
      if (idx === fromIdx || idx === toIdx || canPlace(idx)) {
        chosen.push(idx);
      }
    }
    for (let i = 0; i < stops.length; i++) {
      if (!chosen.includes(i) && canPlace(i)) {
        chosen.push(i);
      }
    }
    return new Set(chosen);
  }, [fromIdx, toIdx, stops.length, stopPositionsPct, trackWidthPx]);

  return (
    <div className="mx-3.5 mt-3 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 shadow-sm overflow-hidden">
      {/* Header: Live Corridor Traffic Telemetry */}
      <div className="px-3.5 py-2.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2 min-w-0">
          <span className="inline-flex items-center gap-1 text-xs font-extrabold text-slate-900 dark:text-white">
            <Activity className="w-3.5 h-3.5 text-sky-500" />
            <span>{lang === 'en' ? 'Live Route Traffic' : '實時動態路況與列車/巴士位置'}</span>
          </span>
          {routeDynamics && (
            <span className={`px-2 py-0.5 rounded-full text-[10.5px] font-bold border ${statusMeta.pill}`}>
              ● {statusLabel}
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={onToggleDynamicRouteTraffic}
          className={`px-2 py-1 rounded-lg text-[10.5px] font-bold transition cursor-pointer ${
            showDynamicRouteTraffic
              ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
              : 'bg-slate-100 dark:bg-slate-800 text-slate-500'
          }`}
          title="切換地圖路線實時車速著色"
        >
          {showDynamicRouteTraffic ? '地圖路況著色：開' : '地圖路況著色：關'}
        </button>
      </div>

      {isLoadingDynamics && !routeDynamics ? (
        <div className="py-5 px-4 flex items-center justify-center gap-2 text-xs text-slate-500">
          <Loader2 className="w-4 h-4 animate-spin text-sky-500" />
          <span>正在結合實時 ETA 與道路車速計算動態行車位置...</span>
        </div>
      ) : routeDynamics ? (
        <div className="p-3 space-y-3">
          {/* Quick Live Telemetry Pills */}
          <div className="grid grid-cols-3 gap-1.5 text-center">
            <div className="px-2 py-1.5 rounded-xl bg-slate-50 dark:bg-slate-800/70">
              <div className="text-[10px] text-slate-500 dark:text-slate-400 flex items-center justify-center gap-1">
                <Gauge className="w-3 h-3" />
                <span>{lang === 'en' ? 'Avg Speed' : '動態均速'}</span>
              </div>
              <div className="text-sm font-black text-slate-900 dark:text-white tabular-nums mt-0.5">
                {routeDynamics.avgSpeedKmh} <span className="text-[10px] font-semibold text-slate-400">km/h</span>
              </div>
            </div>

            <div className="px-2 py-1.5 rounded-xl bg-slate-50 dark:bg-slate-800/70">
              <div className="text-[10px] text-slate-500 dark:text-slate-400 flex items-center justify-center gap-1">
                <VehicleGlyph mode={route.mode} />
                <span>{lang === 'en' ? 'On Line' : '行駛中'}</span>
              </div>
              <div className="text-sm font-black text-sky-600 dark:text-sky-400 tabular-nums mt-0.5">
                {routeDynamics.vehicles.length}{' '}
                <span className="text-[10px] font-semibold text-slate-400">
                  {route.mode === 'MTR' || route.mode === 'LRT' ? '列' : '架'}
                </span>
              </div>
            </div>

            <div className="px-2 py-1.5 rounded-xl bg-slate-50 dark:bg-slate-800/70">
              <div className="text-[10px] text-slate-500 dark:text-slate-400 flex items-center justify-center gap-1">
                <Clock className="w-3 h-3" />
                <span>{lang === 'en' ? 'Full Line' : '全程預估'}</span>
              </div>
              <div className="text-sm font-black text-slate-900 dark:text-white tabular-nums mt-0.5">
                {routeDynamics.totalEstimatedMinutes}
                <span className="text-[10px] font-semibold text-slate-400"> 分</span>
                {routeDynamics.totalDelayMinutes >= 1 && (
                  <span className="text-[10px] font-bold text-rose-500 ml-0.5">
                    +{Math.round(routeDynamics.totalDelayMinutes)}
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* VISUAL LIVE LINE DIAGRAM (Traffic-Colored Track + Live Moving Vehicles!) */}
          <div className="rounded-xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200/70 dark:border-slate-800 px-2.5 pt-2 pb-2">
            <div className="flex items-center justify-between text-[10px] text-slate-400 mb-1">
              <span className="font-bold text-slate-500 dark:text-slate-400">
                動態路線視覺圖（點擊站點切換）
              </span>
              <div className="flex items-center gap-2">
                <span className="inline-flex items-center gap-1">
                  <span className="w-2 h-2 rounded-full bg-emerald-500" /> 暢順
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-2 h-2 rounded-full bg-amber-500" /> 緩慢
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-2 h-2 rounded-full bg-rose-500" /> 擠塞
                </span>
              </div>
            </div>

            <div className="overflow-x-auto custom-scroll touch-pan-x pb-1 px-7">
              <div
                className="relative"
                style={{ width: `${trackWidthPx}px`, height: isTwoWayMtr ? '106px' : '84px' }}
              >
                {/* FORWARD VEHICLES LANE (TOP) */}
                {forwardVehicles.map((v) => {
                  const liveRatio = Math.min(
                    0.99,
                    Math.max(0.01, v.progressRatio + v.speedProgressPerSec * elapsedSec),
                  );
                  return (
                    <div
                      key={v.id}
                      title={`${v.directionLabelTc} · 下站 ${v.nextStopNameTc} (${v.etaToNextStopMin}分)`}
                      className="absolute top-1 -translate-x-1/2 z-20 transition-all duration-1000 ease-linear"
                      style={{ left: `${liveRatio * 100}%` }}
                    >
                      <div
                        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-slate-900 text-white text-[9.5px] font-black shadow-md border"
                        style={{ borderColor: LEVEL_STYLES[v.trafficStatus].hex }}
                      >
                        <VehicleSideIcon mode={v.mode} accentColor={route.color} width={19} height={11} />
                        <span>▶</span>
                      </div>
                    </div>
                  );
                })}

                {/* TRAFFIC-COLORED SEGMENTED TRACK LINE */}
                <div
                  className="absolute left-0 right-0 h-2.5 flex items-center"
                  style={{ top: '34px' }}
                >
                  {routeDynamics.segments.map((seg, i) => {
                    const leftPct = stopPositionsPct[i] ?? 0;
                    const rightPct = stopPositionsPct[i + 1] ?? 100;
                    const widthPct = Math.max(0.5, rightPct - leftPct);
                    const inJourney =
                      journeyStats !== null && i >= journeyStats.spanMin && i < journeyStats.spanMax;
                    return (
                      <div
                        key={i}
                        title={`#${seg.fromSeq}→#${seg.toSeq}: ${seg.speedKmh} km/h · 約 ${seg.estimatedMinutes} 分`}
                        className="absolute h-2 rounded-full transition-colors"
                        style={{
                          left: `${leftPct}%`,
                          width: `${widthPct}%`,
                          backgroundColor: LEVEL_STYLES[seg.status].hex,
                          boxShadow: inJourney ? '0 0 0 2.5px rgba(56,189,248,0.65)' : undefined,
                          zIndex: inJourney ? 6 : 2,
                        }}
                      />
                    );
                  })}
                </div>

                {/* INTERACTIVE STOP NODES ON THE LINE */}
                {stops.map((st, i) => {
                  const pct = stopPositionsPct[i] ?? 0;
                  const isFrom = i === fromIdx;
                  const isTo = i === toIdx;
                  const shortName = pickLang(lang, st.nameTc, st.nameSc, st.nameEn)
                    .replace(/\(.*?\)/g, '')
                    .slice(0, 4);
                  const showLabel = visibleLabelIndices.has(i);

                  return (
                    <button
                      key={`${st.stopId}-${i}`}
                      type="button"
                      onClick={() => onSelectStop(st)}
                      title={`#${st.seq ?? i + 1} ${pickLang(lang, st.nameTc, st.nameSc, st.nameEn)}`}
                      className="absolute -translate-x-1/2 z-10 flex flex-col items-center cursor-pointer group"
                      style={{ left: `${pct}%`, top: '31px' }}
                    >
                      <span
                        className={`rounded-full border-2 transition-transform group-hover:scale-125 ${
                          isFrom
                            ? 'w-4 h-4 bg-sky-500 border-white shadow-md scale-110'
                            : isTo
                              ? 'w-4 h-4 bg-violet-600 border-white shadow-md scale-110'
                              : 'w-3 h-3 bg-white dark:bg-slate-900 border-slate-600 dark:border-slate-300'
                        }`}
                      />
                      {showLabel && (
                        <span
                          className={`mt-1 text-[9.5px] whitespace-nowrap leading-none ${
                            isFrom
                              ? 'font-black text-sky-600 dark:text-sky-400'
                              : isTo
                                ? 'font-black text-violet-600 dark:text-violet-400'
                                : 'font-medium text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          {shortName}
                        </span>
                      )}
                    </button>
                  );
                })}

                {/* REVERSE VEHICLES LANE (BOTTOM - MTR TWO-WAY TRAINS!) */}
                {isTwoWayMtr &&
                  reverseVehicles.map((v) => {
                    const liveRatio = Math.min(
                      0.99,
                      Math.max(0.01, v.progressRatio + v.speedProgressPerSec * elapsedSec),
                    );
                    return (
                      <div
                        key={v.id}
                        title={`${v.directionLabelTc} · 下站 ${v.nextStopNameTc} (${v.etaToNextStopMin}分)`}
                        className="absolute bottom-0.5 -translate-x-1/2 z-20 transition-all duration-1000 ease-linear"
                        style={{ left: `${liveRatio * 100}%` }}
                      >
                        <div className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-slate-800 text-sky-200 text-[9.5px] font-black shadow-md border border-sky-400">
                          <span>◀</span>
                          <VehicleSideIcon
                            mode={v.mode}
                            accentColor={route.color}
                            facingLeft
                            width={19}
                            height={11}
                          />
                        </div>
                      </div>
                    );
                  })}
              </div>
            </div>
          </div>

          {/* JOURNEY TIME ESTIMATOR (FROM -> TO WITH LIVE TRAFFIC IMPACT) */}
          {stops.length >= 2 && (
            <div className="rounded-xl bg-slate-900 dark:bg-slate-950 text-white p-3 space-y-2.5">
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span className="font-bold text-sky-300 flex items-center gap-1">
                  <Flag className="w-3.5 h-3.5" />
                  <span>{lang === 'en' ? 'Dynamic Journey Time Estimator' : '點對點動態車程與到站估算'}</span>
                </span>
                {journeyStats && (
                  <span className="font-mono text-emerald-400 font-extrabold tabular-nums">
                    約 {journeyStats.arrivalClock} 抵達
                  </span>
                )}
              </div>

              {/* From -> To selector row */}
              <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-1.5">
                <div className="px-2 py-1.5 rounded-lg bg-white/10 text-xs font-bold truncate">
                  <span className="text-[10px] text-sky-300 block font-semibold">上車站</span>
                  <span className="truncate block">
                    #{stops[fromIdx]?.seq ?? fromIdx + 1}{' '}
                    {pickLang(lang, stops[fromIdx]?.nameTc, stops[fromIdx]?.nameSc, stops[fromIdx]?.nameEn)}
                  </span>
                </div>

                <ArrowRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />

                <div className="px-2 py-1 rounded-lg bg-white/10">
                  <span className="text-[10px] text-violet-300 block font-semibold">目的地 (可選擇)</span>
                  <select
                    aria-label="選擇目的地車站"
                    value={stops[toIdx]?.stopId ?? ''}
                    onChange={(e) => {
                      const picked = stops.find((s) => s.stopId === e.target.value) ?? null;
                      onSelectDestinationStop(picked);
                    }}
                    className="w-full bg-transparent text-xs font-bold text-white focus:outline-none cursor-pointer"
                  >
                    {stops.map((s, idx) => (
                      <option
                        key={`${s.stopId}-${idx}`}
                        value={s.stopId}
                        disabled={idx === fromIdx}
                        className="text-slate-900"
                      >
                        #{s.seq ?? idx + 1} {pickLang(lang, s.nameTc, s.nameSc, s.nameEn)}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Wait + Ride = Total visual bar */}
              {journeyStats && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs tabular-nums">
                    <span className="text-slate-300">
                      等車 <b className="text-amber-300">{journeyStats.waitMin !== null ? `${journeyStats.waitMin}分` : '--'}</b>
                      {' + '}行車 <b className="text-white">{journeyStats.rideMin}分</b>
                      <span className="text-[10px] text-slate-400 ml-1">({journeyStats.stopCount}站 · {journeyStats.avgKmh}km/h)</span>
                    </span>
                    <span className="font-black text-emerald-400">
                      合共 {journeyStats.totalMin} 分鐘
                    </span>
                  </div>

                  {/* Stacked progress bar */}
                  <div className="h-2 rounded-full bg-white/10 overflow-hidden flex">
                    {journeyStats.waitMin !== null && journeyStats.waitMin > 0 && (
                      <div
                        className="bg-amber-400 h-full"
                        style={{
                          width: `${Math.max(10, Math.round((journeyStats.waitMin / Math.max(1, journeyStats.totalMin)) * 100))}%`,
                        }}
                      />
                    )}
                    <div
                      className="h-full flex-1"
                      style={{ backgroundColor: LEVEL_STYLES[journeyStats.worstStatus].hex }}
                    />
                  </div>

                  {journeyStats.delayMin >= 0.8 && (
                    <div className="text-[10.5px] text-amber-300 font-semibold">
                      ⚠ 沿途實時交通較慢，已動態計入約 +{journeyStats.delayMin} 分鐘延誤。
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}
