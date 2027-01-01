import type { FirebaseApp } from 'firebase/app';
import type { FirebaseClientConfig } from '../../shared/types';
import { isNativeApp, resolveApiUrl } from '../utils/platform';

const CONFIG_STORAGE_KEY = 'hk_transit_fcm_config_v1';
const TOKEN_STORAGE_KEY = 'hk_transit_fcm_token_v1';

let swRegistration: ServiceWorkerRegistration | null = null;
let firebaseAppInstance: FirebaseApp | null = null;
let unsubscribeForeground: (() => void) | null = null;

export function getDefaultEnvFirebaseConfig(): FirebaseClientConfig {
  return {
    apiKey: import.meta.env.VITE_FIREBASE_API_KEY || '',
    authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || '',
    projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || '',
    storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || '',
    messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || '',
    appId: import.meta.env.VITE_FIREBASE_APP_ID || '',
    vapidKey: import.meta.env.VITE_FIREBASE_VAPID_KEY || '',
  };
}

export function loadFirebaseConfig(): FirebaseClientConfig {
  try {
    const raw = localStorage.getItem(CONFIG_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<FirebaseClientConfig>;
      return { ...getDefaultEnvFirebaseConfig(), ...parsed };
    }
  } catch {
    // ignore
  }
  return getDefaultEnvFirebaseConfig();
}

export function saveFirebaseConfig(config: FirebaseClientConfig) {
  localStorage.setItem(CONFIG_STORAGE_KEY, JSON.stringify(config));
}

export function getSavedFcmToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function isFirebaseConfigComplete(cfg: FirebaseClientConfig): boolean {
  return Boolean(cfg.apiKey && cfg.projectId && cfg.messagingSenderId && cfg.appId && cfg.vapidKey);
}

export function isIosSafariWithoutPwaInstall(): boolean {
  if (typeof window === 'undefined') return false;
  const ua = navigator.userAgent;
  const isIos = /iPad|iPhone|iPod/.test(ua);
  const isStandalone =
    window.matchMedia?.('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return isIos && !isStandalone;
}

export async function registerPwaServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (typeof window === 'undefined' || isNativeApp() || !('serviceWorker' in navigator)) return null;
  if (swRegistration) return swRegistration;
  try {
    swRegistration = await navigator.serviceWorker.register('/firebase-messaging-sw.js', {
      scope: '/',
    });
    await navigator.serviceWorker.ready;
    return swRegistration;
  } catch (err) {
    console.warn('[PWA] Service Worker registration failed:', err);
    return null;
  }
}

export async function requestNotificationPermission(): Promise<NotificationPermission | 'unsupported'> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  if (Notification.permission === 'granted') return 'granted';
  return Notification.requestPermission();
}

export async function showPwaNotification(
  title: string,
  body: string,
  data?: Record<string, string>,
): Promise<boolean> {
  if (typeof window === 'undefined' || !('Notification' in window)) return false;
  if (Notification.permission !== 'granted') return false;

  const reg = await registerPwaServiceWorker();
  if (reg && 'showNotification' in reg) {
    await reg.showNotification(title, {
      body,
      icon: '/icons/icon-192.png',
      badge: '/icons/icon-192.png',
      tag: data?.tag || `hk-transit-${Date.now()}`,
      data: { url: '/', ...(data ?? {}) },
    });
    return true;
  }

  new Notification(title, { body, icon: '/icons/icon-192.png' });
  return true;
}

export async function initFcmAndGetToken(
  config: FirebaseClientConfig,
  onForegroundMessage?: (payload: { title: string; body: string; data?: Record<string, string> }) => void,
): Promise<{ token: string | null; statusMessage: string }> {
  const perm = await requestNotificationPermission();
  if (perm === 'unsupported') {
    return { token: null, statusMessage: '此瀏覽器暫不支援系統通知 (iOS 請先添加到主畫面後開啟)' };
  }
  if (perm !== 'granted') {
    return { token: null, statusMessage: '通知權限尚未授權，請在瀏覽器設定中允許通知。' };
  }

  const reg = await registerPwaServiceWorker();
  if (!reg) {
    return { token: null, statusMessage: 'Service Worker 無法註冊（需在 HTTPS 或 localhost 環境下運行）。' };
  }

  if (!isFirebaseConfigComplete(config)) {
    return {
      token: null,
      statusMessage: 'PWA 系統通知已啟用！如需雲端 FCM Token 推送，請填寫下方 Firebase Web 設定及 VAPID Key。',
    };
  }

  const [{ getApps, initializeApp, deleteApp }, { getMessaging, getToken, isSupported, onMessage }] =
    await Promise.all([import('firebase/app'), import('firebase/messaging')]);

  const supported = await isSupported().catch(() => false);
  if (!supported) {
    return { token: null, statusMessage: '此瀏覽器環境不支援 Firebase Messaging，已改用 PWA 本地推送模式。' };
  }

  try {
    if (unsubscribeForeground) {
      unsubscribeForeground();
      unsubscribeForeground = null;
    }
    if (firebaseAppInstance) {
      await deleteApp(firebaseAppInstance).catch(() => undefined);
      firebaseAppInstance = null;
    }
    for (const app of getApps()) {
      await deleteApp(app).catch(() => undefined);
    }

    firebaseAppInstance = initializeApp({
      apiKey: config.apiKey,
      authDomain: config.authDomain || `${config.projectId}.firebaseapp.com`,
      projectId: config.projectId,
      storageBucket: config.storageBucket || `${config.projectId}.appspot.com`,
      messagingSenderId: config.messagingSenderId,
      appId: config.appId,
    });

    const messaging = getMessaging(firebaseAppInstance);
    const token = await getToken(messaging, {
      vapidKey: config.vapidKey,
      serviceWorkerRegistration: reg,
    });

    if (!token) {
      return { token: null, statusMessage: '無法取得 FCM Token，請檢查 VAPID Key 與 Firebase 專案設定。' };
    }

    localStorage.setItem(TOKEN_STORAGE_KEY, token);

    // Register token with backend
    await fetch(resolveApiUrl('/api/notifications/register'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token }),
    });

    // Listen to foreground FCM messages
    unsubscribeForeground = onMessage(messaging, (payload) => {
      const title = payload.notification?.title || payload.data?.title || 'HK Live Transit · 到站提醒';
      const body = payload.notification?.body || payload.data?.body || '';
      void showPwaNotification(title, body, payload.data as Record<string, string>);
      onForegroundMessage?.({ title, body, data: payload.data as Record<string, string> });
    });

    return { token, statusMessage: 'FCM 推送通知已連線並註冊成功！' };
  } catch (err) {
    return {
      token: null,
      statusMessage: `FCM 初始化失敗：${(err as Error).message}`,
    };
  }
}
