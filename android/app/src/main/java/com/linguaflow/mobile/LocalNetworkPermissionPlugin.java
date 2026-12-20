package com.linguaflow.mobile;

import android.Manifest;
import android.content.pm.PackageManager;
import android.os.Build;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

@CapacitorPlugin(
    name = "LocalNetworkPermission",
    permissions = {
        @Permission(
            alias = "localNetwork",
            strings = { Manifest.permission.ACCESS_LOCAL_NETWORK }
        )
    }
)
public class LocalNetworkPermissionPlugin extends Plugin {
    private static final int ANDROID_17_API_LEVEL = 37;

    private boolean requiresLocalNetworkPermission() {
        return Build.VERSION.SDK_INT >= ANDROID_17_API_LEVEL;
    }

    private String resolvePermissionStatus() {
        if (!requiresLocalNetworkPermission()) {
            return "granted";
        }
        int granted = ContextCompat.checkSelfPermission(
            getContext(),
            Manifest.permission.ACCESS_LOCAL_NETWORK
        );
        if (granted == PackageManager.PERMISSION_GRANTED) {
            return "granted";
        }
        PermissionState state = getPermissionState("localNetwork");
        if (state == PermissionState.DENIED) {
            return "denied";
        }
        return "prompt";
    }

    @PluginMethod
    public void checkLocalNetworkPermission(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("status", resolvePermissionStatus());
        ret.put("required", requiresLocalNetworkPermission());
        ret.put("sdkInt", Build.VERSION.SDK_INT);
        call.resolve(ret);
    }

    @PluginMethod
    public void requestLocalNetworkPermission(PluginCall call) {
        if (!requiresLocalNetworkPermission()) {
            JSObject ret = new JSObject();
            ret.put("status", "granted");
            ret.put("required", false);
            ret.put("sdkInt", Build.VERSION.SDK_INT);
            call.resolve(ret);
            return;
        }
        if (ContextCompat.checkSelfPermission(getContext(), Manifest.permission.ACCESS_LOCAL_NETWORK)
                == PackageManager.PERMISSION_GRANTED) {
            JSObject ret = new JSObject();
            ret.put("status", "granted");
            ret.put("required", true);
            ret.put("sdkInt", Build.VERSION.SDK_INT);
            call.resolve(ret);
            return;
        }
        requestPermissionForAlias("localNetwork", call, "localNetworkPermCallback");
    }

    @PermissionCallback
    private void localNetworkPermCallback(PluginCall call) {
        if (call == null) {
            return;
        }
        JSObject ret = new JSObject();
        ret.put("status", resolvePermissionStatus());
        ret.put("required", requiresLocalNetworkPermission());
        ret.put("sdkInt", Build.VERSION.SDK_INT);
        call.resolve(ret);
    }
}
