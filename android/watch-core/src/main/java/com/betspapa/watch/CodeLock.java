package com.betspapa.watch;

import java.util.regex.Pattern;

/**
 * Codes-tab booking codes on the Play build. Other builds stay open because they cannot sell Pro.
 * The page writes the verified expiry into {@link #PREFS}; a code alert reads it before the page opens.
 */
public final class CodeLock {
    public static final String PREFS = "betspapa.pro";
    public static final String EXPIRY = "expiryMs";
    public static final String PRODUCT = "productId";
    public static final String YEARLY = "betspapa_pro_yearly";
    /** Owner forever grant. It counts as yearly, so Expert alerts stay open. */
    public static final String OWNER = "betspapa_pro_owner";

    private static final Pattern REPLACED = Pattern.compile("\\b[A-Za-z0-9]{4,12}\\s+replaced by\\s+[A-Za-z0-9]{4,12}\\b");
    private static final Pattern OPEN_DOT = Pattern.compile("\\bOpen\\s*\\.");

    private CodeLock() {}

    /** Play without a future expiry keeps the code locked. Website, sideload and iOS pass playStore false. */
    public static boolean open(boolean playStore, long expiryMs, long now) {
        if (!playStore) return true;
        return expiryMs > now;
    }

    /** Expert alerts open only while the yearly plan is still active. Other builds stay open. */
    public static boolean yearly(boolean playStore, long expiryMs, String productId, long now) {
        if (!playStore) return true;
        return open(true, expiryMs, now) && (YEARLY.equals(productId) || OWNER.equals(productId));
    }

    /** Play calls these Expert. Website and sideload call them NerdyTips. The id does not change. */
    public static boolean expertStrategy(String id) {
        return id != null && id.startsWith("nerdy");
    }

    /** Alert copy with the booking code removed. Matches redactBookingCode in src/lib/proAccess.ts. */
    public static String redact(String text, String code) {
        String out = text == null ? "" : text;
        out = REPLACED.matcher(out).replaceAll("a new code replaced the previous one");
        if (code != null && code.length() >= 4) {
            out = out.replaceAll("\\b" + Pattern.quote(code) + "\\b", "");
        }
        out = OPEN_DOT.matcher(out).replaceAll("A new code is in.");
        out = out.replaceAll("[ \\t]{2,}", " ");
        out = out.replaceAll("\\s+([.,])", "$1");
        return out.trim();
    }
}
