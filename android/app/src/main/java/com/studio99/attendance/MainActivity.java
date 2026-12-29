package com.studio99.attendance;

import android.content.res.Configuration;
import android.graphics.RectF;
import android.graphics.drawable.ColorDrawable;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.webkit.WebView;
import androidx.activity.OnBackPressedCallback;
import androidx.core.content.ContextCompat;
import androidx.core.splashscreen.SplashScreen;
import com.getcapacitor.BridgeActivity;

/** Screens and assets ship in the APK and update themselves (Screens.java). API requests use the same HTTPS origin as before. */
public class MainActivity extends BridgeActivity {
    private boolean handlingBack;
    private boolean blue;
    private OpeningScreen opening;

    /** Screens change under someone's hands only when they come back after this long. */
    private static final long AWAY_MS = 5 * 60_000L;
    /** New screens that have not reported in after this long in view are undone. */
    private static final long TRIAL_MS = 20_000L;
    private static volatile boolean visible;
    private static volatile long leftAt;
    private long awayMs;
    private final Handler timer = new Handler(Looper.getMainLooper());
    private final Runnable trialOver = this::undoScreens;

    /** Whether nobody has had the app open for this long. A process started only to update counts as away. */
    static boolean awayFor(long ms) {
        return !visible && (leftAt == 0 || SystemClock.elapsedRealtime() - leftAt >= ms);
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        SplashScreen launch = SplashScreen.installSplashScreen(this);
        registerPlugin(AttendanceExport.class);
        registerPlugin(AppUpdater.class);
        registerPlugin(Opening.class);
        // Before Capacitor loads the page.
        Screens.get(this).start();
        super.onCreate(savedInstanceState);
        if (bridge == null) return;
        opening = new OpeningScreen(this);
        // Swap at once: the sheet underneath already looks the same. Both this and Capacitor reset the bar icons.
        launch.setOnExitAnimationListener(view -> { view.remove(); keepBars(); });
        getWindow().getDecorView().post(this::keepBars);
        bridge.setWebViewClient(new StudioClient(bridge));
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override public void handleOnBackPressed() {
                if (handlingBack) return;
                WebView web = getBridge().getWebView();
                handlingBack = true;
                // Let the visible sheet, signup step or route consume Back before leaving the app.
                web.evaluateJavascript("window.dispatchEvent(new Event('studio99:back',{cancelable:true}))", result -> {
                    if (isFinishing() || isDestroyed()) return;
                    if ("true".equals(result)) {
                        if (web.canGoBack()) web.goBack();
                        else moveTaskToBack(true);
                    }
                    web.postDelayed(() -> handlingBack = false, 300);
                });
            }
        });
    }

    @Override
    public void onStart() {
        awayMs = leftAt == 0 ? 0 : SystemClock.elapsedRealtime() - leftAt;
        visible = true;
        super.onStart();
        watchTrial();
        UpdateJob.schedule(this);
        new Thread(() -> Screens.get(this).check(), "studio99-screens").start();
    }

    @Override
    public void onStop() {
        leftAt = SystemClock.elapsedRealtime();
        visible = false;
        timer.removeCallbacks(trialOver);
        super.onStop();
        UpdateJob.left(this);
    }

    private void watchTrial() {
        timer.removeCallbacks(trialOver);
        if (Screens.get(this).onTrial()) timer.postDelayed(trialOver, TRIAL_MS);
    }

    /** Back to the last working screens, if the ones in use have not proved themselves. */
    void undoScreens() {
        timer.removeCallbacks(trialOver);
        if (bridge != null && Screens.get(this).undo()) bridge.reload();
    }

    boolean applyScreens() {
        if (bridge == null || awayMs < AWAY_MS || !Screens.get(this).waiting()) return false;
        awayMs = 0;
        Screens.get(this).start();
        // Looks like the app opening, not like a page reloading.
        opening = new OpeningScreen(this);
        keepBars();
        bridge.getWebView().reload();
        watchTrial();
        return true;
    }

    private void keepBars() {
        if (opening != null) opening.lightBars(blue || opening.covering());
    }

    /** Colours the bars, and the window behind them, like the page: blue on a full blue screen, else the app's grey. */
    @SuppressWarnings("deprecation") // Android 15 ignores the bar colours and draws the page there instead.
    void setBlue(boolean blue) {
        this.blue = blue;
        int top = ContextCompat.getColor(this, blue ? R.color.opening : R.color.systemBarTop);
        getWindow().setBackgroundDrawable(new ColorDrawable(top));
        getWindow().setStatusBarColor(top);
        getWindow().setNavigationBarColor(ContextCompat.getColor(this, blue ? R.color.opening : R.color.systemBarBottom));
        if (opening != null) opening.setBlueBelow(blue);
    }

    @Override
    public void onConfigurationChanged(Configuration config) {
        super.onConfigurationChanged(config);
        // Capacitor sets the bar icons again here.
        getWindow().getDecorView().post(this::keepBars);
    }

    void finishOpening(RectF card, float radius) {
        if (opening != null) opening.finish(card, radius);
    }
}
