package com.studio99.attendance;

import android.net.Uri;
import android.os.Bundle;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebViewClient;
import java.io.IOException;
import java.io.InputStream;
import java.util.Collections;

public class MainActivity extends BridgeActivity {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(AttendanceExport.class);
        registerPlugin(AppUpdater.class);
        super.onCreate(savedInstanceState);
    }

    @Override
    protected void load() {
        super.load();
        Uri localOrigin = Uri.parse(bridge.getLocalUrl());

        bridge.setWebViewClient(new BridgeWebViewClient(bridge) {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri url = request.getUrl();
                String path = url.getPath();
                if (request.isForMainFrame() && "GET".equals(request.getMethod())
                    && localOrigin.getScheme().equals(url.getScheme())
                    && localOrigin.getAuthority().equals(url.getAuthority())
                    && path != null && path.matches("(/[a-zA-Z0-9_-]+)+/?")) {
                    // Next exports each route as a directory. Capacitor's default
                    // extensionless URL handling always serves the root index.
                    String asset = "public" + path + (path.endsWith("/") ? "" : "/") + "index.html";
                    try {
                        return html(getAssets().open(asset), 200, "OK");
                    } catch (IOException missingPage) {
                        try {
                            return html(getAssets().open("public/404.html"), 404, "Not Found");
                        } catch (IOException missingFallback) {
                            return super.shouldInterceptRequest(view, request);
                        }
                    }
                }
                return super.shouldInterceptRequest(view, request);
            }
        });
    }

    private WebResourceResponse html(InputStream asset, int status, String reason) {
        InputStream body = bridge.getLocalServer().getJavaScriptInjectedStream(asset);
        return new WebResourceResponse("text/html", "UTF-8", status, reason, Collections.emptyMap(), body);
    }
}
