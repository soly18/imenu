package com.imenu25.pos;

import android.Manifest;
import android.os.Build;

import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

/**
 * Reads the hardware serial number (S/N) of the terminal.
 * Android 8-9 need the READ_PHONE_STATE permission (asked once); Android 10+ only give the serial to system apps,
 * then the plugin answers with no serial and the app falls back to the Android ID.
 */
@CapacitorPlugin(name = "DeviceSerial", permissions = { @Permission(strings = { Manifest.permission.READ_PHONE_STATE }, alias = "phone") })
public class DeviceSerialPlugin extends Plugin {

    @com.getcapacitor.PluginMethod
    public void get(PluginCall call) {
        int sdk = Build.VERSION.SDK_INT;
        if (sdk >= 26 && sdk < 29 && getPermissionState("phone") != PermissionState.GRANTED) {
            requestPermissionForAlias("phone", call, "phoneCallback");
            return;
        }
        answer(call);
    }

    @PermissionCallback
    private void phoneCallback(PluginCall call) {
        answer(call);
    }

    @SuppressWarnings("deprecation")
    private void answer(PluginCall call) {
        String serial = null;
        try {
            serial = Build.VERSION.SDK_INT >= 26 ? Build.getSerial() : Build.SERIAL;
        } catch (Throwable ignored) { /* not allowed on this Android version */ }
        if (serial != null && (serial.trim().isEmpty() || "unknown".equalsIgnoreCase(serial.trim()))) serial = null;
        JSObject out = new JSObject();
        out.put("serial", serial);
        call.resolve(out);
    }
}
