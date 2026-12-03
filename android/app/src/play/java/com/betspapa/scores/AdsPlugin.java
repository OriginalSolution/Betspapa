package com.betspapa.scores;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Play build has no AdMob SDK. These stubs keep the JS bridge from crashing.
 * To restore ads for Pro: compile src/commercial, add play-services-ads, and the APPLICATION_ID.
 */
@CapacitorPlugin(name = "Ads")
public class AdsPlugin extends Plugin {
    @PluginMethod
    public void placeBanner(PluginCall call) {
        call.resolve();
    }

    @PluginMethod
    public void hideBanner(PluginCall call) {
        call.resolve();
    }

    @PluginMethod
    public void showRewarded(PluginCall call) {
        call.reject("Ads are not in the Play build.");
    }
}
