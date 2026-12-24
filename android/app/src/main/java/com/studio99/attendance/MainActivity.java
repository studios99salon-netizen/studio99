package com.studio99.attendance;

import android.os.Bundle;
import android.webkit.WebView;
import androidx.activity.OnBackPressedCallback;
import com.getcapacitor.BridgeActivity;

/** Every page comes from the live site (server.url in capacitor.config.json). The APK holds only the "No connection" page. */
public class MainActivity extends BridgeActivity {
    private boolean handlingBack;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(AttendanceExport.class);
        registerPlugin(AppUpdater.class);
        super.onCreate(savedInstanceState);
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
}
