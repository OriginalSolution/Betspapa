package com.betspapa.scores.watch;

import android.app.Service;
import android.app.Notification;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import com.betspapa.watch.AlertPlanner;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Polls while a followed match is about to start or in play.
 * Stays in the foreground the whole time, including while the user is in the app,
 * so leaving the app or swiping it away does not have to start a service from the background.
 * The WebView is frozen in the background on Android 12+, so this does not use it.
 */
public class ScoreWatchService extends Service {
    static final String ACTION_POLL = "com.betspapa.scores.watch.POLL";

    private final Handler handler = new Handler(Looper.getMainLooper());
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private PowerManager.WakeLock lock;
    private final Runnable tick = new Runnable() {
        @Override
        public void run() {
            io.execute(new Runnable() {
                @Override
                public void run() {
                    poll();
                }
            });
        }
    };

    private boolean foregroundOk;

    @Override
    public void onCreate() {
        super.onCreate();
        WatchRuntime.serviceRunning = true;
        // Android gives a service started with startForegroundService() about five seconds to call
        // startForeground(). Do it before anything that reads the disk or touches the notification
        // channels, with a notification that needs no saved state.
        foregroundOk = startInForeground(true);
        AlertPoster.ensure(this);
        PowerManager power = (PowerManager) getSystemService(POWER_SERVICE);
        if (power != null) {
            lock = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "betspapa:watch");
            lock.setReferenceCounted(false);
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        WatchRuntime.serviceRunning = true;
        // Every start must call startForeground again (a redelivered start counts as a new one).
        // Quick notification first, the full one (live count) is set by the poll loop.
        foregroundOk = startInForeground(true) || foregroundOk;
        if (!foregroundOk) {
            // Android refused a foreground service (for example the app was not allowed to start one).
            // Leaving it running would crash the app after a few seconds. Stop, and let the watchdog alarm retry.
            WatchScheduler.armWatchdog(this);
            stopSelf();
            return START_NOT_STICKY;
        }
        holdWake();
        handler.removeCallbacks(tick);
        handler.post(tick);
        WatchScheduler.armWatchdog(this);
        return START_STICKY;
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        // HiOS often kills the process immediately after a swipe. The alarm is what starts the watcher again.
        WatchScheduler.scheduleRestart(this);
        WatchScheduler.armWatchdog(this);
        holdWake();
        startInForeground();
    }

    /**
     * Android 15 caps a dataSync foreground service at six hours and kills the app if it is
     * still running when this fires. Stop cleanly; the watchdog alarm starts a fresh one.
     */
    @Override
    public void onTimeout(int startId, int fgsType) {
        WatchScheduler.armWatchdog(this);
        stopForeground(STOP_FOREGROUND_REMOVE);
        stopSelf();
    }

    @Override
    public void onDestroy() {
        handler.removeCallbacks(tick);
        io.shutdownNow();
        if (lock != null && lock.isHeld()) lock.release();
        WatchRuntime.serviceRunning = false;
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private void poll() {
        holdWake();
        final WatchRuntime.PollResult result;
        try {
            result = WatchRuntime.pollOnce(this);
        } finally {
            releaseWake();
        }
        handler.post(new Runnable() {
            @Override
            public void run() {
                startInForeground();
                WatchScheduler.armWatchdog(ScoreWatchService.this);
                // Idle matches stay on a slow native loop. Stopping here is what left HiOS silent until the app opened.
                long delay = result.hot ? result.nextDelayMs : WatchScheduler.WATCHDOG_MS;
                handler.postDelayed(tick, Math.max(delay, AlertPlanner.POLL_MS));
            }
        });
    }

    private void holdWake() {
        if (lock == null) return;
        if (lock.isHeld()) return;
        lock.acquire(45_000L);
    }

    private void releaseWake() {
        if (lock != null && lock.isHeld()) lock.release();
    }

    private boolean startInForeground() {
        return startInForeground(false);
    }

    /** @param quick true: a notification built without reading saved state, so this returns at once. */
    private boolean startInForeground(boolean quick) {
        Notification note;
        try {
            note = quick ? AlertPoster.watching(this, 0, false) : AlertPoster.watching(this);
        } catch (RuntimeException error) {
            try {
                note = AlertPoster.watching(this, 0, false);
            } catch (RuntimeException second) {
                return false;
            }
        }
        // specialUse is the long-running type for a score watcher. dataSync is capped on Android 15, so it is only the fallback.
        try {
            if (Build.VERSION.SDK_INT >= 34) {
                try {
                    startForeground(AlertPlanner.WATCH_NOTIFICATION_ID, note, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
                } catch (RuntimeException specialUse) {
                    startForeground(AlertPlanner.WATCH_NOTIFICATION_ID, note, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
                }
            } else {
                startForeground(AlertPlanner.WATCH_NOTIFICATION_ID, note);
            }
            return true;
        } catch (RuntimeException error) {
            return false;
        }
    }
}
