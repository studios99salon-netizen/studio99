package com.studio99.attendance;

import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.activity.result.ActivityResult;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;

/**
 * Lets the app update itself: reports the installed build, downloads a newer APK from the app's own server,
 * checks its SHA-256 and hands it to Android's installer. Android only installs it when it is signed with the
 * same key as the installed app.
 */
@CapacitorPlugin(name = "AppUpdater")
public class AppUpdater extends Plugin {
    private static final String APK_PATH = "/api/app/android/";

    private File apkFile() {
        return new File(new File(getContext().getCacheDir(), "updates"), "update.apk");
    }

    private boolean canInstall() {
        return Build.VERSION.SDK_INT < Build.VERSION_CODES.O || getContext().getPackageManager().canRequestPackageInstalls();
    }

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
            result.put("canInstall", canInstall());
            result.put("device", deviceName());
            result.put("screens", Screens.get(getContext()).current());
            // Whether a new APK installs by itself, and the newest build that turned out to need a tap.
            result.put("silent", SilentInstall.allowed(getContext()));
            result.put("needsTap", SilentInstall.needsTap(getContext()));
            call.resolve(result);
        } catch (PackageManager.NameNotFoundException e) {
            call.reject("Could not read the app version.");
        }
    }

    @PluginMethod
    public void download(PluginCall call) {
        String url = call.getString("url", "");
        String expected = call.getString("sha256", "").toLowerCase();
        String server = bridge.getLocalUrl();
        Uri target = Uri.parse(url);
        Uri origin = server == null ? null : Uri.parse(server);
        // Only APKs from this app's own server, over HTTPS.
        if (origin == null || !"https".equals(target.getScheme()) || !origin.getHost().equals(target.getHost())
            || target.getPath() == null || !target.getPath().startsWith(APK_PATH) || !expected.matches("[0-9a-f]{64}")) {
            call.reject("Invalid update.");
            return;
        }
        execute(() -> {
            int[] last = { -1 };
            try {
                boolean intact = Net.file(url, expected, apkFile(), (received, total) -> {
                    int percent = total > 0 ? (int) (received * 100 / total) : -1;
                    if (percent == last[0]) return;
                    last[0] = percent;
                    JSObject progress = new JSObject();
                    progress.put("percent", percent);
                    notifyListeners("progress", progress);
                });
                if (intact) call.resolve();
                else call.reject("The download was damaged. Please try again.");
            } catch (Exception e) {
                call.reject("Could not download the update. Check your internet and try again.");
            }
        });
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

    @PluginMethod
    public void install(PluginCall call) {
        if (!apkFile().exists()) {
            call.reject("Download the update first.");
            return;
        }
        if (!canInstall()) {
            // Android asks once per app: "Allow from this source".
            Intent settings = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getContext().getPackageName()));
            startActivityForResult(call, settings, "afterInstallPermission");
            return;
        }
        openInstaller(call);
    }

    @ActivityCallback
    private void afterInstallPermission(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (canInstall()) openInstaller(call);
        else call.reject("permission");
    }

    private void openInstaller(PluginCall call) {
        Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", apkFile());
        Intent install = new Intent(Intent.ACTION_VIEW)
            .setDataAndType(uri, "application/vnd.android.package-archive")
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(install);
        call.resolve();
    }
}
