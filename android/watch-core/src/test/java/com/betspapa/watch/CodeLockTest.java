package com.betspapa.watch;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class CodeLockTest {
    private static final long NOW = 1_800_000_000_000L;

    @Test
    public void playLocksCodesUntilTheSubscriptionIsStillActive() {
        assertFalse(CodeLock.open(true, 0L, NOW));
        assertFalse(CodeLock.open(true, NOW, NOW));
        assertFalse(CodeLock.open(true, NOW - 1, NOW));
        assertTrue(CodeLock.open(true, NOW + 1, NOW));
    }

    @Test
    public void buildsThatCannotSellProStayOpen() {
        assertTrue(CodeLock.open(false, 0L, NOW));
        assertTrue(CodeLock.open(false, NOW - 1, NOW));
        assertTrue(CodeLock.yearly(false, 0L, "", NOW));
    }

    @Test
    public void expertOpensOnlyOnTheYearlyPlan() {
        assertTrue(CodeLock.expertStrategy("nerdytips"));
        assertTrue(CodeLock.expertStrategy("nerdyladder"));
        assertTrue(CodeLock.expertStrategy("nerdym-over25"));
        assertFalse(CodeLock.expertStrategy("ladder"));
        assertFalse(CodeLock.expertStrategy("oneup"));
        assertTrue(CodeLock.yearly(true, NOW + 1, CodeLock.YEARLY, NOW));
        assertTrue(CodeLock.yearly(true, NOW + 1, CodeLock.OWNER, NOW));
        assertFalse(CodeLock.yearly(true, NOW + 1, "betspapa_pro_weekly", NOW));
        assertFalse(CodeLock.yearly(true, NOW + 1, "betspapa_pro_monthly", NOW));
        assertFalse(CodeLock.yearly(true, NOW - 1, CodeLock.YEARLY, NOW));
    }

    @Test
    public void redactsTheBookingCodeFromACodeAlert() {
        assertEquals("Best Mon booked", CodeLock.redact("Best Mon FTQU5Q booked", "FTQU5Q"));
        assertEquals("Gold a new code replaced the previous one", CodeLock.redact("Gold OLD1 replaced by FTQU5Q", "FTQU5Q"));
        assertEquals("A new code is in. The previous code is no longer current.", CodeLock.redact("Open FTQU5Q. The previous code is no longer current.", "FTQU5Q"));
        assertEquals("4 legs: Arsenal vs Chelsea.", CodeLock.redact("4 legs: Arsenal vs Chelsea.", "FTQU5Q"));
        assertFalse(CodeLock.redact("Best Mon FTQU5Q lost", "FTQU5Q").contains("FTQU5Q"));
    }
}
