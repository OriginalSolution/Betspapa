import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.betspapa.scores',
  appName: 'Betspapa',
  webDir: 'dist',
  backgroundColor: '#07080c',
  plugins: {
    SystemBars: {
      insetsHandling: 'css',
      style: 'DARK',
      initialViewportFitValueHint: 'cover',
    },
  },
  android: {
    allowMixedContent: false,
  },
  ios: {
    // Web view runs under the notch / Dynamic Island; the CSS pads with env(safe-area-inset-*).
    contentInset: 'never',
    backgroundColor: '#07080c',
    scrollEnabled: true,
    limitsNavigationsToAppBoundDomains: false,
  },
  server: {
    androidScheme: 'https',
  },
};

export default config;
