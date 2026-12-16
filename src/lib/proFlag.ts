import { isPlayStoreBuild } from './storeBuild';

/**
 * Pro is on from 0.4.62 (owner said yes on 10 Dec 2026; the three Play subscriptions are active:
 * betspapa_pro_weekly / _monthly / _yearly, see HANDOFF §11).
 * Pro only exists in the Google Play build. The website, the sideload APK and iOS cannot buy or
 * restore a Play subscription, so there the Pro link, the paywall and every limit stay off,
 * including the Codes tab, and nothing is locked.
 */
const PRO_SWITCH = true;

/**
 * iOS: Pro must be sold through Apple in-app purchase (Guideline 3.1.1), never Google Play Billing.
 * Until the StoreKit plugin and the App Store products exist (HANDOFF §3a), the App Store build keeps Pro off
 * even though PRO_SWITCH is on for Android. limitsApply() is false for this build, so a Play Codes
 * Premium lock or an Expert yearly-only lock must go through it and must not use isPlayStoreBuild().
 */
export const PRO_UI_ENABLED = PRO_SWITCH && import.meta.env.VITE_STORE_BUILD !== 'ios';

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
