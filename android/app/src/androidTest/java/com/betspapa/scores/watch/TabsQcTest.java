package com.betspapa.scores.watch;

import static org.junit.Assert.assertTrue;

import android.content.Context;
import android.content.Intent;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import androidx.test.runner.lifecycle.ActivityLifecycleMonitorRegistry;
import androidx.test.runner.lifecycle.Stage;
import androidx.test.uiautomator.UiDevice;
import com.betspapa.scores.BuildConfig;
import com.betspapa.scores.MainActivity;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.Test;
import org.junit.runner.RunWith;

/**
 * Photographs every tab against api.betspapa.com and checks the layout.
 * Debug only. Screenshots and one metrics line per tab land on the emulator sdcard.
 * Pro (0.4.62): only the Play build sells it. The Play build must show the Pro link and the paywall with the
 * three plans and Restore purchases, lock the 100% tier for a free user, and show no ad slot. The sideload build
 * must show no Pro link, no purchase button and no lock anywhere.
 * Play build: no bookmaker name and no Load button anywhere. Every tab: the header and the
 * tab bar stay on screen and the last row of content can be scrolled clear of the tab bar.
 */
@RunWith(AndroidJUnit4.class)
public class TabsQcTest {
    private static final String[][] BASE_TABS = {
        {"today", "/"}, {"picks", "/picks"}, {"codes", "/codes"}, {"slips", "/slips"}, {"trends", "/trends"}, {"more", "/more"}, {"settings", "/settings"},
    };
    /** The paywall exists only in the Play build. */
    private static final String[][] TABS = BuildConfig.PLAY_STORE
        ? new String[][] {BASE_TABS[0], BASE_TABS[1], BASE_TABS[2], BASE_TABS[3], BASE_TABS[4], BASE_TABS[5], {"pro", "/pro"}, BASE_TABS[6]}
        : BASE_TABS;

    @Test
    public void everyTabOnProduction() throws Exception {
        String name = InstrumentationRegistry.getArguments().getString("name", "qc");
        Context target = InstrumentationRegistry.getInstrumentation().getTargetContext();
        UiDevice device = UiDevice.getInstance(InstrumentationRegistry.getInstrumentation());
        device.wakeUp();
        device.executeShellCommand("wm dismiss-keyguard");
        device.executeShellCommand("input keyevent 82");
        target.getSharedPreferences(WatchScheduler.PREFS, Context.MODE_PRIVATE)
            .edit()
            .putInt(WatchScheduler.SETUP_VERSION, 3)
            .putBoolean(WatchScheduler.SETUP_FINISHED, true)
            .commit();
        Intent launch = new Intent(target, MainActivity.class);
        launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK);
        target.startActivity(launch);
        MainActivity activity = waitForActivity();
        assertTrue("main activity did not resume", activity != null);
        Thread.sleep(1500);
        jsText(activity, "(function(){localStorage.setItem('betspapa.alertSetup.v1', JSON.stringify({version:3,finished:true})); return true;})()");
        StringBuilder problems = new StringBuilder();
        for (String[] tab : TABS) {
            jsText(activity, "window.location.assign('" + tab[1] + "')");
            String state = "";
            long deadline = System.currentTimeMillis() + 75000L;
            while (System.currentTimeMillis() < deadline) {
                state = jsText(activity, READY);
                if ("ready".equals(state)) break;
                Thread.sleep(700);
            }
            Thread.sleep(800);
            dismissAnr(device);
            shot(device, name + "-" + tab[0]);
            if (!"ready".equals(state)) problems.append(tab[0]).append(" not ready (").append(state).append("); ");
            if ("codes".equals(tab[0])) {
                // The Codes tab must load real strategy cards from the production API, not only a header or an error.
                String cards = jsText(activity, CODE_CARDS);
                System.out.println("qc " + name + " codes cards " + cards);
                int count = 0;
                try {
                    count = Integer.parseInt(cards.trim());
                } catch (NumberFormatException ignored) {
                    count = 0;
                }
                if (count < 3) problems.append("codes tab shows ").append(count).append(" strategy cards; ");
            }
            if ("codes".equals(tab[0])) {
                // 0.4.63: the Daily view must show the NerdyTips Best (S37) and by-market (S38-S52) cards from the server.
                jsText(activity, "window.location.assign('/codes?tab=daily')");
                String nerdy = "";
                long nerdyDeadline = System.currentTimeMillis() + 75000L;
                while (System.currentTimeMillis() < nerdyDeadline) {
                    nerdy = jsText(activity, NERDY_MARKET_CARDS);
                    if (!nerdy.startsWith("0")) break;
                    Thread.sleep(700);
                }
                System.out.println("qc " + name + " codes daily nerdy " + nerdy);
                Thread.sleep(800);
                dismissAnr(device);
                shot(device, name + "-codes-daily-nerdy");
                if (BuildConfig.PLAY_STORE) {
                    // A Play install with no subscription must not show Expert (S37-S52). Sideload keeps them open.
                    if (!nerdy.startsWith("0")) problems.append("codes daily shows Expert cards without a yearly plan; ");
                } else if (nerdy.startsWith("0")) problems.append("codes daily shows no S37-S52 NerdyTips card; ");
                jsText(activity, "window.location.assign('/codes')");
                Thread.sleep(1500);
            }
            if ("more".equals(tab[0])) {
                String pro = jsText(activity, MORE_PRO);
                System.out.println("qc " + name + " more pro link " + pro);
                if (!pro.equals(BuildConfig.PLAY_STORE ? "link" : "none")) problems.append("more tab Pro link is '").append(pro).append("'; ");
            }
            if ("pro".equals(tab[0])) {
                String paywall = jsText(activity, PAYWALL);
                System.out.println("qc " + name + " paywall " + paywall);
                if (!paywall.contains("\"ok\":true")) problems.append("paywall ").append(paywall).append("; ");
            }
            if ("picks".equals(tab[0])) {
                // The first tier tab is 100% (labelled 10/10 in the Play build). A free user sees the lock on it in the Play build and the real picks in the sideload build.
                // The tier tabs can arrive a moment after the page reads as ready, so click until they exist.
                String clicked = "missing";
                for (int attempt = 0; attempt < 20 && !"clicked".equals(clicked); attempt++) {
                    clicked = jsText(activity, "(function(){var all=document.querySelectorAll('.pick-tier'); var b=all[0]; if(b) b.click(); return b?'clicked':'missing';})()");
                    if (!"clicked".equals(clicked)) Thread.sleep(500);
                }
                Thread.sleep(1200);
                dismissAnr(device);
                shot(device, name + "-picks-100");
                String lock = "open";
                for (int attempt = 0; attempt < 10 && !"locked".equals(lock); attempt++) {
                    lock = jsText(activity, "(function(){return document.querySelector('.pro-lock')?'locked':'open';})()");
                    if (!"locked".equals(lock) && BuildConfig.PLAY_STORE) Thread.sleep(500);
                    else if (!BuildConfig.PLAY_STORE) break;
                }
                System.out.println("qc " + name + " picks 100% tier " + lock + " (tier tab " + clicked + ")");
                if (!lock.equals(BuildConfig.PLAY_STORE ? "locked" : "open")) problems.append("100% tier is ").append(lock).append("; ");
                jsText(activity, "(function(){var all=document.querySelectorAll('.pick-tier'); var b=all[all.length-1]; if(b) b.click(); return 'ok';})()");
                Thread.sleep(500);
            }
            // Scroll to the bottom, then measure the last content row against the tab bar.
            String metrics = jsText(activity, METRICS);
            System.out.println("qc " + name + " " + tab[0] + " " + metrics);
            device.executeShellCommand("mkdir -p /sdcard/Download/betspapa-qc");
            device.executeShellCommand("sh -c \"echo '" + name + " " + tab[0] + " " + metrics.replace("'", "") + "' >> /sdcard/Download/betspapa-qc/" + name + "-metrics.txt\"");
            Thread.sleep(400);
            dismissAnr(device);
            shot(device, name + "-" + tab[0] + "-bottom");
            if (!metrics.contains("\"problem\":\"\"")) problems.append(tab[0]).append(' ').append(metrics).append("; ");
        }
        assertTrue("layout problems: " + problems, problems.length() == 0);
    }

    private static final String MORE_PRO = "(function(){var t=document.body.innerText||''; return /Betspapa Pro/.test(t)?'link':'none';})()";

    /** Paywall on the Play build: three plans with a period each, a subscribe button per plan, Restore, and Play cancel text. */
    private static final String PAYWALL = "(function(){"
        + "var t=document.body.innerText||''; var main=document.querySelector('.main'); var mt=main?main.innerText:'';"
        + "var plans=/week/.test(mt)&&/month/.test(mt)&&/year/.test(mt);"
        + "var prices=(mt.match(/(GHS|GH\\u20b5|\\u20b5)\\s?[0-9]/g)||[]).length;"
        + "var buy=[].slice.call(document.querySelectorAll('.pro-prices .btn')).filter(function(n){return /Subscribe with Play/i.test(n.textContent||'');}).length;"
        + "var restore=/Restore purchases/.test(mt); var manage=/Manage subscription/.test(mt);"
        + "var ads=document.querySelectorAll('.ad-slot').length;"
        + "var ok=plans&&prices>=3&&buy===3&&restore&&manage&&ads===0;"
        + "return JSON.stringify({ok:ok,plans:plans,prices:prices,buy:buy,restore:restore,manage:manage,ads:ads});})()";

    /** Count of S37-S52 cards on Codes Daily, then the names; scrolls the first into view. */
    private static final String NERDY_MARKET_CARDS = "(function(){"
        + "var cards=[].slice.call(document.querySelectorAll('.code-card')).filter(function(c){var i=c.querySelector('i'); var m=i&&/^S(3[7-9]|4[0-9]|5[0-2])$/.test((i.textContent||'').trim()); return m;});"
        + "if(cards[0]) cards[0].scrollIntoView({block:'start'}); window.scrollBy(0,-90);"
        + "return cards.length+' '+cards.map(function(c){var i=c.querySelector('i'); var s=c.querySelector('strong'); return (i?i.textContent:'')+':'+(s?s.textContent:'');}).join('|');})()";

    private static final String CODE_CARDS = "(function(){return String(document.querySelectorAll('.code-card').length);})()";

    private static final String READY = "(function(){"
        + "var splash=document.getElementById('boot-splash');"
        + "if(splash && !splash.classList.contains('is-gone')) return 'splash';"
        + "if(document.querySelector('.code-skel')) return 'skeleton';"
        + "var main=document.querySelector('.main');"
        + "if(!main || (main.innerText||'').length<120) return 'empty';"
        + "return 'ready';"
        + "})()";

    /** Scrolls .main to the end, then reports header, tab bar, last content row, and bookmaker text. */
    private static final String METRICS = "(function(){"
        + "var main=document.querySelector('.main'); var tab=document.querySelector('.tabbar'); var top=document.querySelector('.topbar');"
        + "var out={play:" + (BuildConfig.PLAY_STORE ? "true" : "false") + ",vw:innerWidth,vh:innerHeight};"
        + "if(main) main.scrollTop=main.scrollHeight;"
        + "var problem=[];"
        + "if(top){var t=top.getBoundingClientRect(); out.topTop=Math.round(t.top); out.topBottom=Math.round(t.bottom); if(t.top<0) problem.push('header above screen');}"
        + "var tabVisible=false;"
        + "if(tab && getComputedStyle(tab).display!=='none'){var b=tab.getBoundingClientRect(); tabVisible=true; out.tabTop=Math.round(b.top); out.tabBottom=Math.round(b.bottom); if(b.bottom>innerHeight+1) problem.push('tab bar below screen');}"
        + "if(main){var rows=[].slice.call(main.querySelectorAll('article,section,li,button,a,p,h2')).filter(function(n){var r=n.getBoundingClientRect(); return r.height>0 && r.width>0 && n.offsetParent!==null && !n.closest('.tabbar,.topbar,.sidenav');});"
        + "var last=0; rows.forEach(function(n){var r=n.getBoundingClientRect(); if(r.bottom>last) last=r.bottom;}); out.lastBottom=Math.round(last);"
        + "if(tabVisible && last>out.tabTop+1) problem.push('content under tab bar by '+Math.round(last-out.tabTop)+'px');}"
        + "var text=document.body.innerText||'';"
        + "if(" + (BuildConfig.PLAY_STORE ? "true" : "false") + "){"
        + "if(/sportybet|football\\.com|msport|betika|betpawa|betway/i.test(text)) problem.push('bookmaker name in Play build');"
        + "var load=[].slice.call(document.querySelectorAll('button,a')).filter(function(n){return /^\\s*load\\s*$/i.test(n.textContent||'');}).length; if(load) problem.push('Load button in Play build x'+load);}"
        + "if(document.querySelector('.ad-slot')) problem.push('ad slot on screen');"
        + "if(" + (BuildConfig.PLAY_STORE ? "false" : "true") + "){if(/Betspapa Pro|Subscribe with Play|Restore purchases|Early code . Pro|Codes are part of Pro|Expert is part of the yearly plan/.test(text)) problem.push('Pro text in a build that cannot sell Pro');}"
        + "out.problem=problem.join(' | ');"
        + "return JSON.stringify(out);})()";

    private static void dismissAnr(UiDevice device) {
        try {
            device.executeShellCommand("am force-stop com.google.android.apps.nexuslauncher");
        } catch (Exception ignored) {
            /* a missing launcher must not fail the shot */
        }
    }

    private static void shot(UiDevice device, String name) throws Exception {
        device.executeShellCommand("mkdir -p /sdcard/Download/betspapa-qc");
        device.executeShellCommand("screencap -p /sdcard/Download/betspapa-qc/" + name + ".png");
    }

    private static MainActivity waitForActivity() throws InterruptedException {
        long deadline = System.currentTimeMillis() + 25000L;
        while (System.currentTimeMillis() < deadline) {
            AtomicReference<MainActivity> ref = new AtomicReference<MainActivity>();
            InstrumentationRegistry.getInstrumentation().runOnMainSync(new Runnable() {
                @Override
                public void run() {
                    for (android.app.Activity activity : ActivityLifecycleMonitorRegistry.getInstance().getActivitiesInStage(Stage.RESUMED)) {
                        if (activity instanceof MainActivity) ref.set((MainActivity) activity);
                    }
                }
            });
            if (ref.get() != null) return ref.get();
            Thread.sleep(200);
        }
        return null;
    }

    private static String jsText(MainActivity activity, final String script) {
        final AtomicReference<String> value = new AtomicReference<String>("");
        final AtomicBoolean done = new AtomicBoolean(false);
        InstrumentationRegistry.getInstrumentation().runOnMainSync(new Runnable() {
            @Override
            public void run() {
                android.webkit.WebView web = activity.getBridge() == null ? null : activity.getBridge().getWebView();
                if (web == null) {
                    done.set(true);
                    return;
                }
                web.evaluateJavascript(script, result -> {
                    if (result == null || "null".equals(result)) value.set("");
                    else if (result.length() >= 2 && result.startsWith("\"") && result.endsWith("\"")) {
                        value.set(result.substring(1, result.length() - 1).replace("\\\"", "\"").replace("\\\\", "\\"));
                    } else value.set(result);
                    done.set(true);
                });
            }
        });
        long deadline = System.currentTimeMillis() + 8000L;
        while (!done.get() && System.currentTimeMillis() < deadline) {
            try {
                Thread.sleep(40);
            } catch (InterruptedException error) {
                return "";
            }
        }
        return value.get();
    }
}
