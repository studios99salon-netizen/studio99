package com.studio99.attendance;

import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.os.Build;
import android.util.Base64;
import android.util.Log;
import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.security.SignatureException;
import java.security.cert.CertificateFactory;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * New screens without a new APK. Each deploy publishes a signed list of the app's files (scripts/build-screens.mjs). The
 * app downloads the ones it does not have yet, in the background, and moves to them the next time it opens.
 * The list must be signed with the key that signed this app, just like an APK.
 */
final class Screens {
    static final String TAG = "Studio99Updates";
    private static Screens instance;

    private final Context context;
    private final SharedPreferences prefs;
    private final File root;
    private final ScreenState state = new ScreenState();
    private final Object checking = new Object();
    /** File hash to its path in the APK, for everything that has not changed since the APK was built. */
    private final Map<String, String> packed = new HashMap<>();
    private String packedId = "";
    /** Path to file hash for the downloaded copy in use, or null while the APK's own screens are. */
    private volatile Map<String, String> files;

    static synchronized Screens get(Context context) {
        if (instance == null) instance = new Screens(context.getApplicationContext());
        return instance;
    }

    private Screens(Context context) {
        this.context = context;
        prefs = context.getSharedPreferences("screens", Context.MODE_PRIVATE);
        root = new File(context.getFilesDir(), "screens");
        try {
            JSONObject list = new JSONObject(read(context.getAssets().open("public/screens.json")));
            packedId = list.getString("id");
            for (Map.Entry<String, String> file : paths(list).entrySet()) packed.put(file.getValue(), file.getKey());
        } catch (IOException | JSONException e) {
            Log.w(TAG, "This build has no list of its screens", e);
        }
        long build = build(context);
        if (prefs.getLong("build", 0) == build) {
            state.current = prefs.getString("current", ScreenState.APK);
            state.previous = prefs.getString("previous", ScreenState.APK);
            state.staged = prefs.getString("staged", null);
            state.trial = prefs.getBoolean("trial", false);
            state.starts = prefs.getInt("starts", 0);
            String broken = prefs.getString("broken", "");
            if (!broken.isEmpty()) state.broken.addAll(Arrays.asList(broken.split(",")));
        } else {
            // A new APK brings its own, newer screens.
            prefs.edit().clear().putLong("build", build).commit();
            tidy();
        }
        use();
    }

    static long build(Context context) {
        try {
            PackageInfo info = context.getPackageManager().getPackageInfo(context.getPackageName(), 0);
            return Build.VERSION.SDK_INT >= Build.VERSION_CODES.P ? info.getLongVersionCode() : info.versionCode;
        } catch (PackageManager.NameNotFoundException e) {
            return 0;
        }
    }

    // ---- What the app shows -----------------------------------------------------------------------------------------

    synchronized void start() {
        state.start();
        save();
        use();
        Log.i(TAG, "Screens: " + state.current + (state.trial ? " (start " + state.starts + ")" : ""));
    }

    synchronized boolean waiting() { return state.staged != null; }
    synchronized boolean onTrial() { return state.trial; }
    synchronized String current() { return state.current; }

    synchronized void confirm() {
        if (!state.trial) return;
        state.confirm();
        save();
        Log.i(TAG, "Screens work: " + state.current);
    }

    /** Puts the last working screens back. Returns whether the page has to load again. */
    synchronized boolean undo() {
        String failed = state.current;
        if (!state.undo()) return false;
        save();
        use();
        Log.w(TAG, "Screens did not start: " + failed + ". Back to " + state.current);
        return true;
    }

    boolean downloaded() { return files != null; }

    /** The file behind an address such as /login/, or null when this copy has none. */
    InputStream open(String path) throws IOException {
        Map<String, String> files = this.files;
        String sha = files == null ? null : files.get(path);
        if (sha == null) throw new FileNotFoundException(path);
        File saved = saved(sha);
        if (saved.exists()) return new FileInputStream(saved);
        String asset = packed.get(sha);
        if (asset == null) throw new FileNotFoundException(path);
        return context.getAssets().open("public/" + asset);
    }

    boolean has(String path) {
        Map<String, String> files = this.files;
        return files != null && files.containsKey(path);
    }

    /** Reads the file list of the copy in use. Without one, the APK's screens are used. */
    private void use() {
        if (!ScreenState.APK.equals(state.current)) {
            try {
                Map<String, String> next = paths(new JSONObject(read(new FileInputStream(list(state.current)))));
                for (String sha : next.values()) if (!packed.containsKey(sha) && !saved(sha).exists()) throw new FileNotFoundException(sha);
                files = next;
                return;
            } catch (IOException | JSONException e) {
                Log.w(TAG, "Screens are incomplete", e);
                state.current = state.previous = ScreenState.APK;
                state.trial = false;
                save();
            }
        }
        files = null;
    }

    // ---- Downloading ------------------------------------------------------------------------------------------------

    /** Looks for newer screens and downloads them. Slow: never call it on the main thread. */
    void check() {
        synchronized (checking) {
            try {
                JSONObject signed = new JSONObject(Net.text(Net.ORIGIN + "/app-screens/manifest.json", 2_000_000));
                String text = signed.getString("list");
                if (!signedByUs(text, signed.getString("signature"))) throw new IOException("The list is not signed by Studio99");
                JSONObject list = new JSONObject(text);
                String id = list.getString("id");
                if (!id.matches("[0-9a-f]{64}")) throw new IOException("Bad id");
                // These screens need something only a newer APK has. The APK updater brings it.
                if (list.getLong("minBuild") > build(context)) return;
                if (id.equals(packedId)) id = ScreenState.APK;
                synchronized (this) {
                    if (id.equals(state.current) && state.staged != null) {
                        // The newer ones were withdrawn before this phone moved to them.
                        state.staged = null;
                        save();
                    }
                    if (!state.wants(id)) return;
                }
                if (!ScreenState.APK.equals(id)) {
                    download(paths(list), list.getJSONObject("files"));
                    write(list(id), text);
                }
                synchronized (this) {
                    if (!state.wants(id)) return;
                    state.staged = id;
                    save();
                    tidy();
                }
                Log.i(TAG, "Screens ready: " + id);
            } catch (Exception e) {
                // Offline, or halfway through a deploy. Files that did arrive are kept for the next try.
                Log.i(TAG, "No new screens: " + e.getMessage());
            }
        }
    }

    private void download(Map<String, String> paths, JSONObject files) throws Exception {
        ExecutorService pool = Executors.newFixedThreadPool(6);
        try {
            List<Future<?>> jobs = new ArrayList<>();
            Set<String> asked = new HashSet<>();
            for (Map.Entry<String, String> entry : paths.entrySet()) {
                String sha = entry.getValue();
                if (packed.containsKey(sha) || saved(sha).exists() || !asked.add(sha)) continue;
                String url = Net.ORIGIN + "/app-screens/files/" + sha + extension(entry.getKey());
                jobs.add(pool.submit(() -> {
                    if (!Net.file(url, sha, saved(sha), null)) throw new IOException("Damaged file " + entry.getKey());
                    return null;
                }));
            }
            for (Future<?> job : jobs) job.get();
            Log.i(TAG, "Downloaded " + jobs.size() + " of " + files.length() + " files");
        } finally {
            pool.shutdownNow();
        }
    }

    /** Deletes files no copy uses any more. */
    private void tidy() {
        Set<String> keep = new HashSet<>();
        for (String id : new String[] { state.current, state.previous, state.staged }) {
            if (id == null || ScreenState.APK.equals(id)) continue;
            keep.add(list(id).getName());
            try {
                keep.addAll(paths(new JSONObject(read(new FileInputStream(list(id))))).values());
            } catch (IOException | JSONException e) {
                return;
            }
        }
        for (File folder : new File[] { root, new File(root, "files") }) {
            File[] all = folder.listFiles(File::isFile);
            if (all != null) for (File file : all) if (!keep.contains(file.getName())) file.delete();
        }
    }

    /**
     * The same promise Android makes for an APK: only the holder of the app's signing key can change it. A key the app was
     * signed with before a key change still counts, so moving to a new key does not cut phones off.
     */
    @SuppressWarnings("deprecation")
    private boolean signedByUs(String text, String signature) throws Exception {
        PackageManager packages = context.getPackageManager();
        Signature[] signers = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
            ? packages.getPackageInfo(context.getPackageName(), PackageManager.GET_SIGNING_CERTIFICATES).signingInfo.getSigningCertificateHistory()
            : packages.getPackageInfo(context.getPackageName(), PackageManager.GET_SIGNATURES).signatures;
        byte[] bytes = Base64.decode(signature, Base64.DEFAULT);
        CertificateFactory certificates = CertificateFactory.getInstance("X.509");
        for (Signature signer : signers) {
            java.security.Signature check = java.security.Signature.getInstance("SHA256withRSA");
            check.initVerify(certificates.generateCertificate(new ByteArrayInputStream(signer.toByteArray())));
            check.update(text.getBytes(StandardCharsets.UTF_8));
            try { if (check.verify(bytes)) return true; } catch (SignatureException otherKey) { /* a different key size */ }
        }
        return false;
    }

    private File saved(String sha) { return new File(new File(root, "files"), sha); }
    private File list(String id) { return new File(root, id + ".json"); }

    static String extension(String path) {
        int dot = path.lastIndexOf('.');
        return dot > path.lastIndexOf('/') ? path.substring(dot) : "";
    }

    private static Map<String, String> paths(JSONObject list) throws JSONException {
        JSONObject files = list.getJSONObject("files");
        Map<String, String> paths = new HashMap<>();
        for (Iterator<String> names = files.keys(); names.hasNext(); ) {
            String name = names.next(), sha = files.getString(name);
            // A hash is used as a file name.
            if (!sha.matches("[0-9a-f]{64}")) throw new JSONException("Bad hash for " + name);
            paths.put(name, sha);
        }
        return paths;
    }

    private void save() {
        prefs.edit().putString("current", state.current).putString("previous", state.previous).putString("staged", state.staged)
            .putBoolean("trial", state.trial).putInt("starts", state.starts).putString("broken", String.join(",", state.broken)).commit();
    }

    private static String read(InputStream stream) throws IOException {
        try (InputStream in = stream; java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream()) {
            byte[] buffer = new byte[16 * 1024];
            int read;
            while ((read = in.read(buffer)) != -1) out.write(buffer, 0, read);
            return new String(out.toByteArray(), StandardCharsets.UTF_8);
        }
    }

    private static void write(File file, String text) throws IOException {
        file.getParentFile().mkdirs();
        try (OutputStream out = new FileOutputStream(file)) { out.write(text.getBytes(StandardCharsets.UTF_8)); }
    }
}
