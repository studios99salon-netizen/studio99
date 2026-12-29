package com.studio99.attendance;

import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Reports the installed version, keeps the downloaded screens in order (Screens.java) and opens a new APK in the browser.
 * The app cannot install apps itself: Google Play Protect blocks sideloaded apps that can.
 */
@CapacitorPlugin(name = "AppUpdater")
public class AppUpdater extends Plugin {
    private static final String APK_PATH = "/api/app/android/";

    /** The phone's name as its owner sees it in Settings ("realme 11 Pro+"), else its maker and model. */
    private String deviceName() {
        String named = Build.VERSION.SDK_INT >= Build.VERSION_CODES.N_MR1
            ? Settings.Global.getString(getContext().getContentResolver(), Settings.Global.DEVICE_NAME) : null;
        if (named != null && !named.trim().isEmpty()) return named.trim();
        String maker = Build.MANUFACTURER == null ? "" : Build.MANUFACTURER.trim();
        String model = Build.MODEL == null ? "" : Build.MODEL.trim();
        if (maker.isEmpty() || model.toLowerCase().startsWith(maker.toLowerCase())) return model;
        return Character.toUpperCase(maker.charAt(0)) + maker.substring(1) + " " + model;
    }

    @PluginMethod
    public void info(PluginCall call) {
        try {
            PackageInfo info = getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), 0);
            long build = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P ? info.getLongVersionCode() : info.versionCode;
            JSObject result = new JSObject();
            result.put("build", build);
            result.put("version", info.versionName);
            result.put("device", deviceName());
            result.put("screens", Screens.get(getContext()).current());
            call.resolve(result);
        } catch (PackageManager.NameNotFoundException e) {
            call.reject("Could not read the app version.");
        }
    }

    /** Opens a new APK's link in the browser. Android's own installer takes over once it is downloaded. */
    @PluginMethod
    public void openDownload(PluginCall call) {
        Uri target = Uri.parse(call.getString("url", ""));
        String server = bridge.getLocalUrl();
        // Only APKs from this app's own server, over HTTPS.
        if (server == null || !"https".equals(target.getScheme()) || !Uri.parse(server).getHost().equals(target.getHost())
            || target.getPath() == null || !target.getPath().startsWith(APK_PATH)) {
            call.reject("Invalid update.");
            return;
        }
        try {
            getContext().startActivity(new Intent(Intent.ACTION_VIEW, target).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            call.resolve();
        } catch (ActivityNotFoundException e) {
            call.reject("Install a browser such as Chrome to download the update.");
        }
    }

    /** The page is up and has not crashed (components/VersionCheck.tsx). */
    @PluginMethod
    public void screensReady(PluginCall call) {
        Screens.get(getContext()).confirm();
        call.resolve();
    }

    /** The page crashed. Screens that had not proved themselves yet are undone. */
    @PluginMethod
    public void screensFailed(PluginCall call) {
        getActivity().runOnUiThread(((MainActivity) getActivity())::undoScreens);
        call.resolve();
    }

    /** Moves to downloaded screens, when the person was away long enough not to notice. The page loads again if so. */
    @PluginMethod
    public void applyScreens(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            JSObject result = new JSObject();
            result.put("applied", ((MainActivity) getActivity()).applyScreens());
            call.resolve(result);
        });
    }
}
