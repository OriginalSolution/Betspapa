import { isPlayStoreBuild } from './storeBuild';

/**
 * Pro is on from 0.4.62 (owner said yes on 10 Dec 2026; the three Play subscriptions are active:
 * betspapa_pro_weekly / _monthly / _yearly, see HANDOFF §11).
 * Pro only exists in the Google Play build. The website and the sideload APK cannot buy from Play,
 * so there the Pro link, the paywall and every limit stay off and nothing is locked.
 */
export const PRO_UI_ENABLED = true;

/** True when this build sells Pro and applies the free-tier limits. */
export function proUiOn(play: boolean = isPlayStoreBuild()): boolean {
  return PRO_UI_ENABLED && play;
}

/**
 * Ads stay off in every build. The Play build has no AdMob SDK, and the sideload build only ever
 * had Google's test units. Turn this on only after real AdMob ad units, the privacy policy and the
 * Data safety form are updated.
 */
export const ADS_ENABLED = false;
