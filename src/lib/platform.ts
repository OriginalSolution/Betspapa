import { Capacitor } from '@capacitor/core';

/** The native shell the app runs in. 'web' for the website and tests. */
export function nativePlatform(): 'ios' | 'android' | 'web' {
  try {
    const platform = Capacitor.getPlatform();
    return platform === 'ios' || platform === 'android' ? platform : 'web';
  } catch {
    return 'web';
  }
}

export function isIosApp(): boolean {
  return nativePlatform() === 'ios';
}

export function isAndroidNative(): boolean {
  return nativePlatform() === 'android';
}
