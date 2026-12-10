/**
 * Keep this false on production until the owner says yes AND the three Play subscriptions
 * (betspapa_pro_weekly / _monthly / _yearly, see HANDOFF §11) are active in Play Console.
 * From 0.4.61 the Play build carries the Play Billing library so those products can be created;
 * nothing is sold while this is false. Ads: the Play build still has no AdMob SDK (a real AdMob
 * app id and ad units are needed first); the sideload build uses Google's test units only.
 */
export const PRO_UI_ENABLED = false;
