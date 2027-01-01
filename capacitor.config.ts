import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.masonchong.hklivetransit',
  appName: 'HK Live Transit',
  webDir: 'dist',
  backgroundColor: '#080e1a',
  server: {
    androidScheme: 'https',
    hostname: 'app.hklivetransit.local',
    cleartext: false,
  },
  android: {
    backgroundColor: '#080e1a',
    allowMixedContent: false,
    captureInput: true,
    webContentsDebuggingEnabled: false,
  },
  plugins: {
    StatusBar: {
      overlaysWebView: true,
      style: 'DARK',
      backgroundColor: '#080e1a',
    },
  },
};

export default config;
