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
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;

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
            call.resolve(result);
        } catch (PackageManager.NameNotFoundException e) {
            call.reject("Could not read the app version.");
        }
    }

    @PluginMethod
    public void download(PluginCall call) {
        String url = call.getString("url", "");
        String expected = call.getString("sha256", "").toLowerCase();
        String server = bridge.getServerUrl();
        Uri target = Uri.parse(url);
        Uri origin = server == null ? null : Uri.parse(server);
        // Only APKs from this app's own server, over HTTPS.
        if (origin == null || !"https".equals(target.getScheme()) || !origin.getHost().equals(target.getHost())
            || target.getPath() == null || !target.getPath().startsWith(APK_PATH) || !expected.matches("[0-9a-f]{64}")) {
            call.reject("Invalid update.");
            return;
        }
        execute(() -> {
            File file = apkFile();
            file.getParentFile().mkdirs();
            HttpURLConnection connection = null;
            try {
                connection = (HttpURLConnection) new URL(url).openConnection();
                connection.setConnectTimeout(15000);
                connection.setReadTimeout(30000);
                if (connection.getResponseCode() != 200) throw new Exception("HTTP " + connection.getResponseCode());
                long total = connection.getContentLengthLong();
                MessageDigest sha = MessageDigest.getInstance("SHA-256");
                long received = 0;
                int lastPercent = -1;
                try (InputStream in = connection.getInputStream(); OutputStream out = new FileOutputStream(file)) {
                    byte[] buffer = new byte[64 * 1024];
                    int read;
                    while ((read = in.read(buffer)) != -1) {
                        out.write(buffer, 0, read);
                        sha.update(buffer, 0, read);
                        received += read;
                        int percent = total > 0 ? (int) (received * 100 / total) : -1;
                        if (percent != lastPercent) {
                            lastPercent = percent;
                            JSObject progress = new JSObject();
                            progress.put("percent", percent);
                            notifyListeners("progress", progress);
                        }
                    }
                }
                StringBuilder hex = new StringBuilder();
                for (byte b : sha.digest()) hex.append(String.format("%02x", b));
                if (!hex.toString().equals(expected)) {
                    file.delete();
                    call.reject("The download was damaged. Please try again.");
                    return;
                }
                call.resolve();
            } catch (Exception e) {
                file.delete();
                call.reject("Could not download the update. Check your internet and try again.");
            } finally {
                if (connection != null) connection.disconnect();
            }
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
