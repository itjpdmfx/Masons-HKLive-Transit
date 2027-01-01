import { Capacitor } from '@capacitor/core';

const DEFAULT_REMOTE_API_ORIGIN = 'https://masons-hk-live-transit.vercel.app';

export function isNativeApp(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

export function isNativeAndroid(): boolean {
  try {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
  } catch {
    return false;
  }
}

/**
 * Resolves relative `/api/...` paths:
 * - On Web (Vercel / local Vite dev): keeps relative `/api/...`
 * - Inside Native Android APK: routes securely over HTTPS to the live Vercel HK (`hkg1`) backend
 */
export function resolveApiUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  if (!isNativeApp()) return path;

  const envOrigin = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.trim();
  const origin = (envOrigin || DEFAULT_REMOTE_API_ORIGIN).replace(/\/+$/, '');
  return `${origin}${path.startsWith('/') ? path : `/${path}`}`;
}

export async function triggerNativeHaptic(style: 'light' | 'medium' = 'light'): Promise<void> {
  if (!isNativeApp()) return;
  try {
    const { Haptics, ImpactStyle } = await import('@capacitor/haptics');
    await Haptics.impact({
      style: style === 'medium' ? ImpactStyle.Medium : ImpactStyle.Light,
    });
  } catch {
    // ignore if haptics unsupported
  }
}

export async function syncNativeStatusBar(darkMode: boolean): Promise<void> {
  if (!isNativeApp()) return;
  try {
    const { StatusBar, Style } = await import('@capacitor/status-bar');
    await StatusBar.setOverlaysWebView({ overlay: true });
    await StatusBar.setStyle({ style: darkMode ? Style.Dark : Style.Light });
  } catch {
    // ignore
  }
}
