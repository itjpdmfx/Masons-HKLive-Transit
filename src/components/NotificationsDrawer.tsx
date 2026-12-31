import { useState } from 'react';
import {
  Bell,
  BellRing,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  Send,
  Settings2,
  Smartphone,
  Trash2,
  X,
} from 'lucide-react';
import type { ArrivalAlertRule, FirebaseClientConfig } from '../../shared/types';
import { isIosSafariWithoutPwaInstall } from '../services/fcmClient';

interface NotificationsDrawerProps {
  open: boolean;
  onClose: () => void;
  permission: NotificationPermission | 'unsupported';
  fcmToken: string | null;
  fcmStatusMsg: string;
  serverFcmConfigured: boolean;
  firebaseConfig: FirebaseClientConfig;
  onSaveFirebaseConfig: (cfg: FirebaseClientConfig) => void;
  onEnableNotifications: () => Promise<void>;
  onSendTestPush: () => Promise<void>;
  alerts: ArrivalAlertRule[];
  onToggleAlert: (id: string, enabled: boolean) => Promise<void>;
  onDeleteAlert: (id: string) => Promise<void>;
  canInstallPwa: boolean;
  onInstallPwa: () => Promise<void>;
}

export function NotificationsDrawer({
  open,
  onClose,
  permission,
  fcmToken,
  fcmStatusMsg,
  serverFcmConfigured,
  firebaseConfig,
  onSaveFirebaseConfig,
  onEnableNotifications,
  onSendTestPush,
  alerts,
  onToggleAlert,
  onDeleteAlert,
  canInstallPwa,
  onInstallPwa,
}: NotificationsDrawerProps) {
  const [showConfig, setShowConfig] = useState(false);
  const [draftConfig, setDraftConfig] = useState<FirebaseClientConfig>(firebaseConfig);
  const [copied, setCopied] = useState(false);
  const [testing, setTesting] = useState(false);
  const [enabling, setEnabling] = useState(false);

  if (!open) return null;

  const iosNeedInstall = isIosSafariWithoutPwaInstall();

  const handleCopyToken = async () => {
    if (!fcmToken) return;
    await navigator.clipboard.writeText(fcmToken);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handleSaveAndConnect = async () => {
    onSaveFirebaseConfig(draftConfig);
    setEnabling(true);
    try {
      await onEnableNotifications();
    } finally {
      setEnabling(false);
    }
  };

  const handleTest = async () => {
    setTesting(true);
    try {
      await onSendTestPush();
    } finally {
      setTesting(false);
    }
  };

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
            <span className="w-8 h-8 rounded-xl bg-sky-500/15 text-sky-600 dark:text-sky-400 flex items-center justify-center">
              <BellRing className="w-4 h-4" />
            </span>
            <div>
              <h2 className="text-sm font-extrabold text-slate-900 dark:text-white">
                FCM + PWA 到站推送通知
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                支援手機瀏覽器 PWA 與 Firebase Cloud Messaging
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-10 h-10 flex items-center justify-center rounded-xl text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 active:bg-slate-200 dark:active:bg-slate-700 cursor-pointer touch-manipulation"
            aria-label="關閉通知設定"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto custom-scroll p-4 space-y-4 pb-safe">
          {/* PWA Install Banner */}
          {(canInstallPwa || iosNeedInstall) && (
            <div className="p-3.5 rounded-2xl bg-gradient-to-br from-slate-900 to-sky-950 text-white space-y-2">
              <div className="flex items-center gap-2 text-xs font-bold text-sky-300">
                <Smartphone className="w-4 h-4" />
                <span>安裝為手機 PWA 應用程式</span>
              </div>
              {canInstallPwa ? (
                <>
                  <p className="text-xs text-slate-200 leading-relaxed">
                    安裝至主畫面後可全螢幕使用，並支援後台 FCM 實時到站推送通知。
                  </p>
                  <button
                    type="button"
                    onClick={() => void onInstallPwa()}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 text-xs font-extrabold cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>立即安裝至主畫面</span>
                  </button>
                </>
              ) : (
                <p className="text-xs text-slate-200 leading-relaxed">
                  偵測到您正在使用 iOS Safari：請點擊底部分享按鈕 <span className="font-bold">「分享」→「加入主畫面」</span>，再從主畫面開啟本頁，即可完整啟用 iOS Web Push / FCM 通知。
                </p>
              )}
            </div>
          )}

          {/* Permission & FCM Status Card */}
          <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-700 dark:text-slate-200">通知與 FCM 連線狀態</span>
              <span
                className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                  permission === 'granted'
                    ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                    : permission === 'denied'
                      ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                      : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                }`}
              >
                {permission === 'granted'
                  ? fcmToken
                    ? 'FCM + PWA 已啟用'
                    : 'PWA 通知已授權'
                  : permission === 'denied'
                    ? '權限被封鎖'
                    : '未授權'}
              </span>
            </div>

            {fcmStatusMsg && (
              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">{fcmStatusMsg}</p>
            )}

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={enabling}
                onClick={async () => {
                  setEnabling(true);
                  try {
                    await onEnableNotifications();
                  } finally {
                    setEnabling(false);
                  }
                }}
                className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold transition cursor-pointer disabled:opacity-50"
              >
                <Bell className="w-3.5 h-3.5" />
                <span>{permission === 'granted' ? '重新註冊 FCM / PWA' : '啟用推送通知'}</span>
              </button>

              <button
                type="button"
                disabled={testing}
                onClick={() => void handleTest()}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 dark:hover:bg-slate-700 text-white text-xs font-bold transition cursor-pointer disabled:opacity-50"
              >
                <Send className="w-3.5 h-3.5" />
                <span>{testing ? '發送中...' : '發送測試通知'}</span>
              </button>
            </div>

            {/* FCM Token Box */}
            {fcmToken && (
              <div className="pt-2 border-t border-slate-200 dark:border-slate-800">
                <div className="flex items-center justify-between mb-1">
                  <span className="text-[11px] font-semibold text-slate-500">FCM Registration Token</span>
                  <button
                    type="button"
                    onClick={() => void handleCopyToken()}
                    className="inline-flex items-center gap-1 text-[11px] font-bold text-sky-600 dark:text-sky-400 cursor-pointer"
                  >
                    {copied ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                    <span>{copied ? '已複製' : '複製'}</span>
                  </button>
                </div>
                <div className="p-2 rounded-lg bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-[10px] text-slate-600 dark:text-slate-300 break-all max-h-16 overflow-y-auto">
                  {fcmToken}
                </div>
              </div>
            )}

            <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center justify-between pt-1">
              <span>後端 FCM HTTP v1 伺服器金鑰：</span>
              <span className={serverFcmConfigured ? 'text-emerald-600 font-bold' : 'text-amber-600 font-semibold'}>
                {serverFcmConfigured ? '已設定 (支援背景推送)' : '未設定 (使用即時 PWA 推送)'}
              </span>
            </div>
          </div>

          {/* Active Arrival Watchlist */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-500">
                已追蹤到站提醒 ({alerts.length})
              </h3>
            </div>

            {alerts.length === 0 ? (
              <div className="p-5 rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 text-center text-xs text-slate-500 space-y-1">
                <p className="font-semibold text-slate-700 dark:text-slate-300">尚未設定任何到站提醒</p>
                <p>點選任意巴士或港鐵車站的「到站提醒」按鈕，系統每 30 秒自動追蹤香港政府實時 ETA 並發送通知。</p>
              </div>
            ) : (
              <div className="space-y-2">
                {alerts.map((rule) => (
                  <div
                    key={rule.id}
                    className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2.5"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="px-2 py-0.5 rounded bg-slate-900 dark:bg-sky-500 text-white text-xs font-black">
                          {rule.route}
                        </span>
                        <span className="text-xs font-bold text-slate-900 dark:text-white truncate">
                          {rule.stopNameTc}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500 mt-1 flex items-center gap-2 flex-wrap">
                        <span>往 {rule.destTc || rule.destEn}</span>
                        <span>•</span>
                        <span className="text-sky-600 dark:text-sky-400 font-semibold">
                          ≤ {rule.thresholdMinutes} 分鐘前提醒
                        </span>
                        {rule.lastCheckedMinutes !== undefined && rule.lastCheckedMinutes !== null && (
                          <>
                            <span>•</span>
                            <span className="tabular-nums">現約 {rule.lastCheckedMinutes} 分</span>
                          </>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => void onToggleAlert(rule.id, !rule.enabled)}
                        className={`px-2 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${
                          rule.enabled
                            ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                            : 'bg-slate-200 dark:bg-slate-800 text-slate-500'
                        }`}
                      >
                        {rule.enabled ? '啟用中' : '已暫停'}
                      </button>
                      <button
                        type="button"
                        onClick={() => void onDeleteAlert(rule.id)}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                        title="刪除提醒"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Firebase Web App Config Accordion */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden">
            <button
              type="button"
              onClick={() => setShowConfig((v) => !v)}
              className="w-full px-3.5 py-3 bg-slate-50 dark:bg-slate-900 flex items-center justify-between text-xs font-bold text-slate-700 dark:text-slate-200 cursor-pointer"
            >
              <span className="flex items-center gap-2">
                <Settings2 className="w-4 h-4 text-sky-500" />
                <span>Firebase Web / FCM VAPID 金鑰設定</span>
              </span>
              {showConfig ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            </button>

            {showConfig && (
              <div className="p-3.5 space-y-2.5 bg-white dark:bg-slate-950">
                <p className="text-[11px] text-slate-500 leading-relaxed">
                  可於 Firebase Console → Project Settings → Cloud Messaging 取得以下設定（亦可寫入專案 <code>.env</code> 檔）。
                </p>
                {(
                  [
                    ['apiKey', 'Firebase API Key'],
                    ['projectId', 'Project ID'],
                    ['messagingSenderId', 'Messaging Sender ID'],
                    ['appId', 'App ID'],
                    ['vapidKey', 'Web Push Certificate (VAPID Key)'],
                  ] as const
                ).map(([key, label]) => (
                  <div key={key}>
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                      {label}
                    </label>
                    <input
                      type="text"
                      value={draftConfig[key]}
                      onChange={(e) => setDraftConfig((prev) => ({ ...prev, [key]: e.target.value.trim() }))}
                      placeholder={`貼上 ${label}`}
                      className="w-full px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-mono text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-sky-500"
                    />
                  </div>
                ))}
                <button
                  type="button"
                  disabled={enabling}
                  onClick={() => void handleSaveAndConnect()}
                  className="w-full mt-1 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold transition cursor-pointer"
                >
                  儲存設定並連線 FCM
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
