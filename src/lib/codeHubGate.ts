import { isNativeApp } from './nativeHttp';
import { isPlayStoreBuild } from './storeBuild';

/**
 * Code Hub crowd picks stay on the public website.
 * The Play build, the iOS build, and the sideload app hide the section.
 */
export function showCodeHub(storeBuild?: string, native = false): boolean {
  if (isPlayStoreBuild(storeBuild)) return false;
  if (native) return false;
  return true;
}

export function codeHubVisible(): boolean {
  return showCodeHub(import.meta.env.VITE_STORE_BUILD, isNativeApp());
}
