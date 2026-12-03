package com.betspapa.scores;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Play build has no Play Billing library. These stubs keep the JS bridge from crashing.
 * To restore billing for Pro: compile src/commercial and add the billingclient dependency.
 */
@CapacitorPlugin(name = "PlayBilling")
public class PlayBillingPlugin extends Plugin {
    @PluginMethod
    public void products(PluginCall call) {
        JSObject result = new JSObject();
        result.put("products", new JSArray());
        call.resolve(result);
    }

    @PluginMethod
    public void purchase(PluginCall call) {
        call.reject("Purchases are not in this Play build.");
    }

    @PluginMethod
    public void restore(PluginCall call) {
        JSObject result = new JSObject();
        result.put("purchases", new JSArray());
        call.resolve(result);
    }

    @PluginMethod
    public void acknowledge(PluginCall call) {
        call.resolve();
    }
}
