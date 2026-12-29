package com.studio99.attendance;

import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInstaller;
import android.net.ConnectivityManager;
import android.os.Build;
import android.util.Log;
import java.io.File;
import java.io.FileInputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.time.Instant;
import org.json.JSONObject;

/**
 * Installs a new APK by itself while nobody is using the app. Android 12 and later let an app replace itself without
 * asking. Where Android still wants a tap, the app shows its own Update card instead (components/AppUpdate.tsx).
 */
public class SilentInstall extends BroadcastReceiver {
    private static final long AWAY_MS = 10 * 60_000L;
    /** The APK is large, so a new release waits this long for Wi-Fi before it uses mobile data. */
    private static final long WIFI_ONLY_MS = 24 * 3600_000L;
    private static final String BUILD = "build";

    private static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences("silent-install", Context.MODE_PRIVATE);
    }

    static boolean allowed(Context context) {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && context.getPackageManager().canRequestPackageInstalls();
    }

    /** The newest build this phone would not install without a tap, or 0. */
    static long needsTap(Context context) { return prefs(context).getLong("needs-tap", 0); }

    /** Slow: never call it on the main thread. */
    static void check(Context context) {
        if (!allowed(context) || !MainActivity.awayFor(AWAY_MS)) return;
        File apk = new File(new File(context.getCacheDir(), "updates"), "silent.apk");
        try {
            JSONObject release = new JSONObject(Net.text(Net.ORIGIN + "/api/app/android", 200_000));
            long build = release.optLong("build", 0);
            JSONObject file = release.optJSONObject("apk");
            if (file == null || build <= Screens.build(context) || build <= needsTap(context)) return;
            ConnectivityManager network = context.getSystemService(ConnectivityManager.class);
            if (network.isActiveNetworkMetered() && System.currentTimeMillis() - published(release) < WIFI_ONLY_MS) return;
            String name = file.getString("file"), sha = file.getString("sha256").toLowerCase();
            if (!name.matches("[A-Za-z0-9._-]+") || !sha.matches("[0-9a-f]{64}")) return;
            Log.i(Screens.TAG, "Downloading build " + build);
            if (!Net.file(Net.ORIGIN + "/api/app/android/" + name, sha, apk, null)) return;
            // Installing closes the app, so only while it has been left alone.
            if (!MainActivity.awayFor(AWAY_MS)) return;
            install(context, apk, build);
        } catch (Exception e) {
            Log.i(Screens.TAG, "No silent install: " + e.getMessage());
        } finally {
            apk.delete();
        }
    }

    private static long published(JSONObject release) {
        try { return Instant.parse(release.getString("published")).toEpochMilli(); } catch (Exception e) { return 0; }
    }

    private static void install(Context context, File apk, long build) throws Exception {
        PackageInstaller installer = context.getPackageManager().getPackageInstaller();
        PackageInstaller.SessionParams params = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
        params.setAppPackageName(context.getPackageName());
        params.setSize(apk.length());
        params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED);
        int id = installer.createSession(params);
        try (PackageInstaller.Session session = installer.openSession(id)) {
            try (InputStream in = new FileInputStream(apk); OutputStream out = session.openWrite("studio99.apk", 0, apk.length())) {
                byte[] buffer = new byte[64 * 1024];
                int read;
                while ((read = in.read(buffer)) != -1) out.write(buffer, 0, read);
                session.fsync(out);
            }
            Intent result = new Intent(context, SilentInstall.class).putExtra(BUILD, build);
            // Android adds the outcome to the intent, so it has to be mutable. It is addressed to this class only.
            session.commit(PendingIntent.getBroadcast(context, id, result, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_MUTABLE).getIntentSender());
            Log.i(Screens.TAG, "Installing build " + build);
        } catch (Exception e) {
            try { installer.abandonSession(id); } catch (RuntimeException gone) { /* already closed */ }
            throw e;
        }
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        if (Intent.ACTION_MY_PACKAGE_REPLACED.equals(intent.getAction())) {
            Log.i(Screens.TAG, "Now on build " + Screens.build(context));
            UpdateJob.schedule(context);
            return;
        }
        int status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
        // Giving up on a session below reports back as aborted; that is not a second refusal.
        if (status == PackageInstaller.STATUS_SUCCESS || status == PackageInstaller.STATUS_FAILURE_ABORTED) return;
        // Android wants a tap, or refused. Never pop up its dialog out of nowhere: the Update card takes over.
        Log.i(Screens.TAG, "Android did not install silently: " + status + " " + intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE));
        // One refusal can be temporary (Android spaces silent installs out), so the next check tries once more.
        long build = intent.getLongExtra(BUILD, 0);
        if (prefs(context).getLong("refused", 0) == build) prefs(context).edit().putLong("needs-tap", build).apply();
        else prefs(context).edit().putLong("refused", build).apply();
        try {
            context.getPackageManager().getPackageInstaller().abandonSession(intent.getIntExtra(PackageInstaller.EXTRA_SESSION_ID, 0));
        } catch (RuntimeException gone) { /* already closed */ }
    }
}
