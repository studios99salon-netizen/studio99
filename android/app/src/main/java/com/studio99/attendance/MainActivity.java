package com.studio99.attendance;

import android.graphics.RectF;
import android.os.Bundle;
import android.webkit.WebView;
import androidx.activity.OnBackPressedCallback;
import androidx.core.splashscreen.SplashScreen;
import com.getcapacitor.BridgeActivity;

/** Screens and assets ship in the APK. API requests use the same HTTPS origin as before. */
public class MainActivity extends BridgeActivity {
    private boolean handlingBack;
    private OpeningScreen opening;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        SplashScreen launch = SplashScreen.installSplashScreen(this);
        registerPlugin(AttendanceExport.class);
        registerPlugin(AppUpdater.class);
        registerPlugin(Opening.class);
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

    private void keepBars() {
        if (opening != null && opening.covering()) opening.lightBars(true);
    }

    void finishOpening(RectF card, float radius) {
        if (opening != null) opening.finish(card, radius);
    }
}
