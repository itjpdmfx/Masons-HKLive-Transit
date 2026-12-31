import { Activity, Camera, Database, Gauge, Layers, RefreshCw, TrainFront, X } from 'lucide-react';
import type { DatasetHealthItem, Language, TrafficDetectorPoint, TrafficSummaryResponse } from '../../shared/types';

interface TrafficInsightsDrawerProps {
  open: boolean;
  onClose: () => void;
  lang: Language;
  traffic: TrafficSummaryResponse | null;
  cameraCount: number;
  datasets: DatasetHealthItem[];
  showTrafficLayer: boolean;
  onToggleTrafficLayer: () => void;
  showCameraLayer: boolean;
  onToggleCameraLayer: () => void;
  showMtrNetwork: boolean;
  onToggleMtrNetwork: () => void;
  isLoadingTraffic: boolean;
  onRefreshTraffic: () => void;
  onFocusDetector: (det: TrafficDetectorPoint) => void;
}

export function TrafficInsightsDrawer({
  open,
  onClose,
  lang,
  traffic,
  cameraCount,
  datasets,
  showTrafficLayer,
  onToggleTrafficLayer,
  showCameraLayer,
  onToggleCameraLayer,
  showMtrNetwork,
  onToggleMtrNetwork,
  isLoadingTraffic,
  onRefreshTraffic,
  onFocusDetector,
}: TrafficInsightsDrawerProps) {
  if (!open) return null;

  const slowestRoads = [...(traffic?.detectors ?? [])]
    .filter((d) => d.speedKmh !== null)
    .sort((a, b) => (a.speedKmh ?? 999) - (b.speedKmh ?? 999))
    .slice(0, 12);

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-[1200] flex items-end md:items-stretch justify-end bg-slate-950/50 backdrop-blur-xs"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full md:max-w-[430px] h-[88dvh] md:h-full rounded-t-3xl md:rounded-none bg-white dark:bg-slate-950 shadow-2xl border-t md:border-t-0 md:border-l border-slate-200 dark:border-slate-800 flex flex-col overflow-hidden"
      >
        {/* Mobile grab handle */}
        <div className="md:hidden pt-2 pb-0.5 flex justify-center shrink-0">
          <div className="w-10 h-1.5 rounded-full bg-slate-300 dark:bg-slate-700" />
        </div>
        {/* Header */}
        <div className="px-4 py-3 md:pt-safe border-b border-slate-200 dark:border-slate-800 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2">
            <span className="w-8 h-8 rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center">
              <Activity className="w-4 h-4" />
            </span>
            <div>
              <h2 className="text-sm font-extrabold text-slate-900 dark:text-white">
                實時道路交通與政府開放數據
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                主要幹道車速 · 偵速攝影機 · DATA.GOV.HK
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={onRefreshTraffic}
              className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              title="更新實時路況"
            >
              <RefreshCw className={`w-4 h-4 ${isLoadingTraffic ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="w-10 h-10 flex items-center justify-center rounded-xl text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 active:bg-slate-200 dark:active:bg-slate-700 cursor-pointer touch-manipulation"
              aria-label="關閉實時路況"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto custom-scroll p-4 space-y-4 pb-safe">
          {/* Interactive Map Layer Toggles */}
          <div className="space-y-2">
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
              <Layers className="w-3.5 h-3.5" />
              <span>實時地圖疊加圖層</span>
            </div>

            <div className="grid grid-cols-1 gap-2">
              <button
                type="button"
                onClick={onToggleTrafficLayer}
                className={`p-3 rounded-xl border flex items-center justify-between transition cursor-pointer ${
                  showTrafficLayer
                    ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-400/60'
                    : 'bg-slate-50 dark:bg-slate-900 border-slate-200 dark:border-slate-800'
                }`}
              >
                <div className="flex items-center gap-2.5 text-left">
                  <Gauge className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                  <div>
                    <div className="text-xs font-bold text-slate-900 dark:text-white">主要幹道實時交通探測器</div>
                    <div className="text-[11px] text-slate-500">
                      {traffic?.stats.totalDetectors ?? 0} 個實時速度 / 車流探測點
                    </div>
                  </div>
                </div>
                <span
                  className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                    showTrafficLayer ? 'bg-emerald-600 text-white' : 'bg-slate-200 dark:bg-slate-800 text-slate-500'
                  }`}
                >
                  {showTrafficLayer ? '顯示中' : '已隱藏'}
                </span>
              </button>

              <button
                type="button"
                onClick={onToggleCameraLayer}
                className={`p-3 rounded-xl border flex items-center justify-between transition cursor-pointer ${
                  showCameraLayer
                    ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-400/60'
                    : 'bg-slate-50 dark:bg-slate-900 border-slate-200 dark:border-slate-800'
                }`}
              >
                <div className="flex items-center gap-2.5 text-left">
                  <Camera className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                  <div>
                    <div className="text-xs font-bold text-slate-900 dark:text-white">偵察車速攝影機箱地點 (SEC)</div>
                    <div className="text-[11px] text-slate-500">運輸署官方 KMZ · {cameraCount} 個機箱位置</div>
                  </div>
                </div>
                <span
                  className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                    showCameraLayer ? 'bg-amber-500 text-slate-950' : 'bg-slate-200 dark:bg-slate-800 text-slate-500'
                  }`}
                >
                  {showCameraLayer ? '顯示中' : '已隱藏'}
                </span>
              </button>

              <button
                type="button"
                onClick={onToggleMtrNetwork}
                className={`p-3 rounded-xl border flex items-center justify-between transition cursor-pointer ${
                  showMtrNetwork
                    ? 'bg-sky-50 dark:bg-sky-950/40 border-sky-400/60'
                    : 'bg-slate-50 dark:bg-slate-900 border-slate-200 dark:border-slate-800'
                }`}
              >
                <div className="flex items-center gap-2.5 text-left">
                  <TrainFront className="w-4 h-4 text-sky-600 dark:text-sky-400" />
                  <div>
                    <div className="text-xs font-bold text-slate-900 dark:text-white">港鐵全線鐵路網絡圖層</div>
                    <div className="text-[11px] text-slate-500">10 條港鐵路線 · 點擊車站查實時班次</div>
                  </div>
                </div>
                <span
                  className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                    showMtrNetwork ? 'bg-sky-600 text-white' : 'bg-slate-200 dark:bg-slate-800 text-slate-500'
                  }`}
                >
                  {showMtrNetwork ? '顯示中' : '已隱藏'}
                </span>
              </button>
            </div>
          </div>

          {/* Live Road Speed KPI Summary */}
          {traffic && (
            <div className="p-3.5 rounded-2xl bg-slate-900 text-white space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-300">全港主要幹道實時車速概覽</span>
                <span className="text-[11px] font-mono text-sky-300 tabular-nums">
                  均速 {traffic.stats.avgSpeedKmh} km/h
                </span>
              </div>
              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="p-2 rounded-xl bg-emerald-500/15 border border-emerald-500/25">
                  <div className="text-lg font-black text-emerald-400 tabular-nums">
                    {traffic.stats.smoothCount}
                  </div>
                  <div className="text-[10px] text-emerald-200 font-semibold">暢順 ≥40km/h</div>
                </div>
                <div className="p-2 rounded-xl bg-amber-500/15 border border-amber-500/25">
                  <div className="text-lg font-black text-amber-400 tabular-nums">
                    {traffic.stats.moderateCount}
                  </div>
                  <div className="text-[10px] text-amber-200 font-semibold">緩慢 20-39</div>
                </div>
                <div className="p-2 rounded-xl bg-rose-500/15 border border-rose-500/25">
                  <div className="text-lg font-black text-rose-400 tabular-nums">
                    {traffic.stats.congestedCount}
                  </div>
                  <div className="text-[10px] text-rose-200 font-semibold">擠塞 &lt;20km/h</div>
                </div>
              </div>
            </div>
          )}

          {/* Slowest / Busy Major Roads */}
          {slowestRoads.length > 0 && (
            <div>
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-2">
                車速較慢路段 (點擊地圖定位)
              </div>
              <div className="space-y-1.5">
                {slowestRoads.map((det) => (
                  <button
                    key={det.id}
                    type="button"
                    onClick={() => {
                      onFocusDetector(det);
                      onClose();
                    }}
                    className="w-full p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 hover:border-sky-400 flex items-center justify-between gap-2 text-left transition cursor-pointer"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-slate-900 dark:text-white truncate">
                        {lang === 'en' ? det.roadNameEn : det.roadNameTc}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {det.district} · 流量 {det.volume ?? '--'} · 佔用率 {det.occupancy ?? '--'}%
                      </div>
                    </div>
                    <span
                      className={`px-2 py-1 rounded-lg text-xs font-black tabular-nums shrink-0 ${
                        det.status === 'congested'
                          ? 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                          : det.status === 'moderate'
                            ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
                            : 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                      }`}
                    >
                      {det.speedKmh} km/h
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Connected Hong Kong Government Datasets Status */}
          <div>
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-2 flex items-center gap-1.5">
              <Database className="w-3.5 h-3.5" />
              <span>已接入 DATA.GOV.HK 開放數據集 ({datasets.length})</span>
            </div>
            <div className="space-y-1.5">
              {datasets.map((ds) => (
                <div
                  key={ds.id}
                  className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200/70 dark:border-slate-800 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-slate-800 dark:text-slate-100 truncate">
                      {ds.name}
                    </div>
                    <div className="text-[10px] text-slate-400 truncate">{ds.provider}</div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {ds.itemCount !== undefined && (
                      <span className="text-[10px] font-mono text-slate-500 tabular-nums">
                        {ds.itemCount.toLocaleString()}
                      </span>
                    )}
                    <span
                      className={`w-2 h-2 rounded-full ${
                        ds.status === 'live'
                          ? 'bg-emerald-500'
                          : ds.status === 'loading'
                            ? 'bg-amber-400 animate-pulse'
                            : 'bg-rose-500'
                      }`}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
