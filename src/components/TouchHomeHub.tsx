import {
  Activity,
  Bell,
  Bus,
  Camera,
  Compass,
  Loader2,
  MapPin,
  Monitor,
  Search,
  Smartphone,
  Sparkles,
  TrainFront,
  X,
} from 'lucide-react';
import type { Language, TransportMode } from '../../shared/types';
import { UI_TEXT } from '../i18n';

export type UiLayoutMode = 'classic' | 'touch';

interface UiModeToggleProps {
  uiMode: UiLayoutMode;
  onChangeMode: (mode: UiLayoutMode) => void;
  lang: Language;
  compact?: boolean;
}

/**
 * Visible 1-tap toggle button across Mobile Phone, iPad, and Desktop
 * to switch instantly between Original Classic UI and Mobile/iPad Touch UI.
 */
export function UiModeToggle({ uiMode, onChangeMode, lang, compact = false }: UiModeToggleProps) {
  const isTouch = uiMode === 'touch';

  if (compact) {
    return (
      <button
        type="button"
        onClick={() => onChangeMode(isTouch ? 'classic' : 'touch')}
        data-testid="ui-mode-toggle"
        className={`inline-flex items-center gap-1 min-h-[36px] px-2.5 py-1.5 rounded-xl text-[11px] font-black shadow-lg backdrop-blur-md border transition cursor-pointer shrink-0 touch-manipulation ${
          isTouch
            ? 'bg-gradient-to-r from-emerald-500 to-teal-500 text-slate-950 border-emerald-300'
            : 'bg-gradient-to-r from-violet-600 to-sky-600 text-white border-sky-300/60'
        }`}
        title={
          isTouch
            ? lang === 'en'
              ? 'Switch back to Original Classic UI'
              : '切換回原版經典介面'
            : lang === 'en'
              ? 'Switch to Mobile & iPad Touch UI'
              : '切換至手機 / iPad 觸控版介面'
        }
        aria-label={isTouch ? '切換原版介面' : '切換手機 iPad 觸控版介面'}
      >
        {isTouch ? <Monitor className="w-3.5 h-3.5" /> : <Smartphone className="w-3.5 h-3.5" />}
        <span>
          {isTouch
            ? lang === 'en'
              ? 'Classic'
              : '原版'
            : lang === 'en'
              ? 'Mobile UI'
              : '觸控版'}
        </span>
      </button>
    );
  }

  return (
    <div
      role="group"
      aria-label={lang === 'en' ? 'Interface Mode Switch' : '介面模式切換'}
      data-testid="ui-mode-toggle"
      className="inline-flex items-center p-1 rounded-2xl bg-slate-900/92 dark:bg-slate-900/95 border border-white/15 shadow-xl backdrop-blur-xl shrink-0"
    >
      <button
        type="button"
        onClick={() => onChangeMode('classic')}
        className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-[11px] font-extrabold transition cursor-pointer touch-manipulation ${
          !isTouch
            ? 'bg-white text-slate-950 shadow-sm'
            : 'text-slate-300 hover:text-white'
        }`}
        title={lang === 'en' ? 'Original Classic Dashboard UI' : '原版經典介面'}
      >
        <Monitor className="w-3.5 h-3.5" />
        <span>{lang === 'en' ? 'Classic' : '原版介面'}</span>
      </button>

      <button
        type="button"
        onClick={() => onChangeMode('touch')}
        className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-[11px] font-extrabold transition cursor-pointer touch-manipulation ${
          isTouch
            ? 'bg-gradient-to-r from-emerald-400 to-sky-400 text-slate-950 shadow-sm'
            : 'text-slate-300 hover:text-white'
        }`}
        title={lang === 'en' ? 'Mobile Phone & iPad Touch UI' : '手機 / iPad 觸控版介面'}
      >
        <Smartphone className="w-3.5 h-3.5" />
        <span>{lang === 'en' ? 'Mobile / iPad' : '手機 / iPad版'}</span>
      </button>
    </div>
  );
}

interface TouchHomeHubProps {
  lang: Language;
  query: string;
  onQueryChange: (q: string) => void;
  onSearchFocus?: () => void;
  isLocating: boolean;
  activeAlertsCount: number;
  onFindNearby: () => void;
  onPickMode: (mode: TransportMode | 'ALL') => void;
  onSelectRouteById: (routeId: string) => void;
  onOpenTraffic: () => void;
  onOpenAlerts: () => void;
}

const TOUCH_POPULAR_LINES: { label: string; sub: string; routeId: string; color: string }[] = [
  { label: '觀塘綫', sub: 'KTL', routeId: 'MTR:KTL', color: '#00A040' },
  { label: '荃灣綫', sub: 'TWL', routeId: 'MTR:TWL', color: '#E2231A' },
  { label: '港島綫', sub: 'ISL', routeId: 'MTR:ISL', color: '#0071CE' },
  { label: '東鐵綫', sub: 'EAL', routeId: 'MTR:EAL', color: '#53B7E8' },
  { label: '屯馬綫', sub: 'TML', routeId: 'MTR:TML', color: '#9A3B26' },
  { label: '機場快綫', sub: 'AEL', routeId: 'MTR:AEL', color: '#00888A' },
  { label: '東涌綫', sub: 'TCL', routeId: 'MTR:TCL', color: '#F7943E' },
  { label: '九巴 1A', sub: '尖沙咀↔中秀茂坪', routeId: 'KMB:1A:O:1', color: '#E31E24' },
  { label: '九巴 968', sub: '元朗↔銅鑼灣', routeId: 'KMB:968:O:1', color: '#E31E24' },
  { label: '城巴 A21', sub: '紅磡↔機場', routeId: 'CTB:A21:O', color: '#D97706' },
  { label: '輕鐵 505', sub: '三聖↔兆康', routeId: 'LRT:505:1', color: '#CA8A04' },
  { label: '中環↔榕樹灣', sub: '港九小輪', routeId: 'FERRY:2:outbound', color: '#0284C7' },
];

/**
 * Apple Maps / iPadOS-inspired Touch-First Home Screen for Mobile Phone & iPad UI Mode.
 * Large 48px search bar, 2x2 high-contrast family-friendly action tiles, and swipeable transit pills.
 */
export function TouchHomeHub({
  lang,
  query,
  onQueryChange,
  onSearchFocus,
  isLocating,
  activeAlertsCount,
  onFindNearby,
  onPickMode,
  onSelectRouteById,
  onOpenTraffic,
  onOpenAlerts,
}: TouchHomeHubProps) {
  const t = UI_TEXT[lang];

  return (
    <div className="flex-1 overflow-y-auto custom-scroll p-3.5 md:p-4 space-y-4 touch-pan-y">
      {/* Large 48px Rounded Glass Search Bar (16px font prevents iOS Safari auto-zoom) */}
      <div className="relative">
        <Search className="w-5 h-5 text-sky-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="text"
          value={query}
          onFocus={() => onSearchFocus?.()}
          onChange={(e) => onQueryChange(e.target.value)}
          placeholder={
            lang === 'en'
              ? 'Search Bus, MTR, Exit, or HK Building...'
              : '搜尋巴士、港鐵站、出口或香港大廈...'
          }
          className="w-full h-12 pl-11 pr-10 rounded-2xl bg-slate-100 dark:bg-slate-800/95 border border-slate-200 dark:border-slate-700/80 text-[16px] font-semibold text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-sky-400 shadow-inner select-text transition"
        />
        {query && (
          <button
            type="button"
            onClick={() => onQueryChange('')}
            className="absolute right-2.5 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer"
            aria-label="Clear search"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* 2x2 Large Touch-Friendly Category Action Tiles */}
      <div className="grid grid-cols-2 gap-2.5">
        <button
          type="button"
          onClick={onFindNearby}
          disabled={isLocating}
          className="group relative overflow-hidden p-3.5 rounded-2xl bg-gradient-to-br from-sky-500/20 via-sky-500/10 to-indigo-500/15 dark:from-sky-500/25 dark:to-indigo-600/20 border border-sky-400/40 text-left transition active:scale-[0.98] cursor-pointer touch-manipulation"
        >
          <div className="flex items-center justify-between">
            <span className="w-10 h-10 rounded-xl bg-sky-500 text-white shadow-md flex items-center justify-center">
              {isLocating ? (
                <Loader2 className="w-5 h-5 animate-spin" />
              ) : (
                <Compass className="w-5 h-5" />
              )}
            </span>
            <span className="px-2 py-0.5 rounded-full bg-sky-500/20 text-sky-600 dark:text-sky-300 text-[10px] font-black">
              GPS + AR
            </span>
          </div>
          <div className="mt-2.5 text-sm font-black text-slate-900 dark:text-white leading-tight">
            {lang === 'en' ? 'Nearby & Walk' : '附近車站 / 步行'}
          </div>
          <div className="mt-0.5 text-[11px] font-medium text-slate-500 dark:text-slate-300 leading-snug">
            {lang === 'en' ? '900m stops & AR guide' : '實時 GPS 方向及 AR 帶路'}
          </div>
        </button>

        <button
          type="button"
          onClick={() => onPickMode('MTR')}
          className="group relative overflow-hidden p-3.5 rounded-2xl bg-gradient-to-br from-rose-500/20 via-[#AC2E44]/15 to-emerald-500/15 dark:from-[#AC2E44]/35 dark:to-emerald-600/20 border border-rose-400/40 text-left transition active:scale-[0.98] cursor-pointer touch-manipulation"
        >
          <div className="flex items-center justify-between">
            <span className="w-10 h-10 rounded-xl bg-[#AC2E44] text-white shadow-md flex items-center justify-center">
              <TrainFront className="w-5 h-5" />
            </span>
            <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 text-[10px] font-black">
              614 出口
            </span>
          </div>
          <div className="mt-2.5 text-sm font-black text-slate-900 dark:text-white leading-tight">
            {lang === 'en' ? 'MTR & Exits' : '港鐵 10 綫與出口'}
          </div>
          <div className="mt-0.5 text-[11px] font-medium text-slate-500 dark:text-slate-300 leading-snug">
            {lang === 'en' ? '98 stations & landmarks' : '98 站實時班次與地標出口'}
          </div>
        </button>

        <button
          type="button"
          onClick={() => onPickMode('KMB')}
          className="group relative overflow-hidden p-3.5 rounded-2xl bg-gradient-to-br from-amber-500/20 via-orange-500/15 to-red-500/15 dark:from-amber-500/25 dark:to-red-600/20 border border-amber-400/40 text-left transition active:scale-[0.98] cursor-pointer touch-manipulation"
        >
          <div className="flex items-center justify-between">
            <span className="w-10 h-10 rounded-xl bg-gradient-to-br from-red-600 to-amber-500 text-white shadow-md flex items-center justify-center">
              <Bus className="w-5 h-5" />
            </span>
            <span className="px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-700 dark:text-amber-300 text-[10px] font-black">
              LIVE ETA
            </span>
          </div>
          <div className="mt-2.5 text-sm font-black text-slate-900 dark:text-white leading-tight">
            {lang === 'en' ? 'Bus & Minibus' : '九巴 / 城巴 / 小巴'}
          </div>
          <div className="mt-0.5 text-[11px] font-medium text-slate-500 dark:text-slate-300 leading-snug">
            {lang === 'en' ? '3D live buses & ETA' : '3D 實時車輛動態與行車時間'}
          </div>
        </button>

        <button
          type="button"
          onClick={onOpenAlerts}
          className="group relative overflow-hidden p-3.5 rounded-2xl bg-gradient-to-br from-emerald-500/20 via-teal-500/15 to-cyan-500/15 dark:from-emerald-500/25 dark:to-teal-600/20 border border-emerald-400/40 text-left transition active:scale-[0.98] cursor-pointer touch-manipulation"
        >
          <div className="flex items-center justify-between">
            <span className="w-10 h-10 rounded-xl bg-emerald-600 text-white shadow-md flex items-center justify-center relative">
              <Bell className="w-5 h-5" />
              {activeAlertsCount > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-500 text-white text-[10px] font-black flex items-center justify-center shadow">
                  {activeAlertsCount}
                </span>
              )}
            </span>
            <span className="px-2 py-0.5 rounded-full bg-teal-500/20 text-teal-700 dark:text-teal-300 text-[10px] font-black">
              FCM/PWA
            </span>
          </div>
          <div className="mt-2.5 text-sm font-black text-slate-900 dark:text-white leading-tight">
            {lang === 'en' ? 'Arrival Alerts' : '到站推送提醒'}
          </div>
          <div className="mt-0.5 text-[11px] font-medium text-slate-500 dark:text-slate-300 leading-snug">
            {lang === 'en' ? 'Push notify before bus arrives' : '提前 3/5/10 分鐘手機通知'}
          </div>
        </button>
      </div>

      {/* Quick Live Traffic & AR Shortcut Strip */}
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={onOpenTraffic}
          className="flex-1 py-2.5 px-3 rounded-xl bg-slate-100 dark:bg-slate-800/90 hover:bg-slate-200 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700/80 flex items-center justify-center gap-2 text-xs font-bold text-slate-700 dark:text-slate-200 cursor-pointer touch-manipulation transition"
        >
          <Activity className="w-4 h-4 text-amber-500" />
          <span>{lang === 'en' ? 'Road Speed & Cameras' : '主要幹道車速與偵速機'}</span>
        </button>
        <button
          type="button"
          onClick={() => onPickMode('LRT')}
          className="py-2.5 px-3 rounded-xl bg-slate-100 dark:bg-slate-800/90 hover:bg-slate-200 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700/80 flex items-center justify-center gap-1.5 text-xs font-bold text-slate-700 dark:text-slate-200 cursor-pointer touch-manipulation transition shrink-0"
        >
          <MapPin className="w-4 h-4 text-amber-400" />
          <span>{lang === 'en' ? 'LRT / Ferry' : '輕鐵 / 渡輪'}</span>
        </button>
      </div>

      {/* Touch-Friendly Horizontal Quick Launch Popular Routes */}
      <div>
        <div className="flex items-center justify-between mb-2">
          <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-400 dark:text-slate-400 flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5 text-sky-400" />
            <span>{t.quickPick}</span>
          </span>
          <span className="text-[10.5px] text-slate-400">
            {lang === 'en' ? 'Swipe →' : '左右滑動 →'}
          </span>
        </div>

        <div className="flex items-stretch gap-2 overflow-x-auto no-scrollbar touch-pan-x pb-1">
          {TOUCH_POPULAR_LINES.map((item) => (
            <button
              key={item.routeId}
              type="button"
              onClick={() => onSelectRouteById(item.routeId)}
              className="shrink-0 min-w-[116px] p-2.5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-sky-400 shadow-xs text-left transition active:scale-[0.97] cursor-pointer touch-manipulation"
            >
              <div className="flex items-center gap-1.5">
                <span
                  className="w-3 h-3 rounded-full shrink-0 shadow-xs"
                  style={{ backgroundColor: item.color }}
                />
                <span className="text-xs font-black text-slate-900 dark:text-white truncate">
                  {item.label}
                </span>
              </div>
              <div className="mt-1 text-[10px] font-semibold text-slate-400 truncate">
                {item.sub}
              </div>
            </button>
          ))}
        </div>
      </div>

      {/* Friendly Tip Footer for AR Walking & MTR Exits */}
      <div className="p-3 rounded-2xl bg-gradient-to-r from-emerald-500/12 via-sky-500/12 to-indigo-500/12 border border-emerald-400/25 flex items-center gap-2.5">
        <span className="w-8 h-8 rounded-xl bg-emerald-500/20 text-emerald-400 flex items-center justify-center shrink-0">
          <Camera className="w-4 h-4" />
        </span>
        <div className="text-[11px] text-slate-600 dark:text-slate-300 leading-snug">
          <span className="font-extrabold text-slate-900 dark:text-white">
            {lang === 'en' ? 'Tip: ' : '小貼士：'}
          </span>
          {lang === 'en'
            ? 'Tap any green MTR Exit badge on the 3D map for instant yellow-line AR walking guidance.'
            : '直接點擊 3D 地圖上的綠底金邊港鐵出口牌，即可一鍵開啟行人路黃色虛線 AR 實景導航！'}
        </div>
      </div>
    </div>
  );
}
