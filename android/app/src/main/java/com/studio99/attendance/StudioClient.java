package com.studio99.attendance;

import android.net.Uri;
import android.webkit.ServiceWorkerClient;
import android.webkit.ServiceWorkerController;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeWebViewClient;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.Collections;

/** Keep the existing HTTPS origin and sessions while serving Next's static export from the APK. */
final class StudioClient extends BridgeWebViewClient {
    private final Bridge bridge;

    StudioClient(Bridge bridge) {
        super(bridge);
        this.bridge = bridge;
        // An older installation may still have a controlling service worker until its next launch.
        ServiceWorkerController.getInstance().setServiceWorkerClient(new ServiceWorkerClient() {
            @Override public WebResourceResponse shouldInterceptRequest(WebResourceRequest request) {
                return intercept(request);
            }
        });
    }

    @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
        return intercept(request);
    }

    private WebResourceResponse intercept(WebResourceRequest request) {
        Uri url = request.getUrl();
        String path = url.getPath();
        if (!"https".equals(url.getScheme()) || !bridge.getHost().equals(url.getAuthority()) || path == null
            || path.equals("/api") || path.startsWith("/api/")) return null;
        // Next asks whether a screen exists before it loads one. Answer from the APK: going online for it delayed every
        // first tap on a tab, and broke them offline.
        if ("HEAD".equals(request.getMethod())) {
            return hasPage(path) ? new WebResourceResponse("text/html", "UTF-8", 200, "OK", Collections.emptyMap(),
                new ByteArrayInputStream(new byte[0])) : null;
        }
        if (!"GET".equals(request.getMethod())) return null;

        // Capacitor normally maps every directory to the root SPA. Next exports a page per directory.
        if (request.isForMainFrame() && !path.equals("/") && !path.contains(".") && !path.contains("\\")) {
            String file = "public" + path + (path.endsWith("/") ? "" : "/") + "index.html";
            try {
                InputStream html = bridge.getContext().getAssets().open(file);
                return new WebResourceResponse("text/html", "UTF-8", bridge.getLocalServer().getJavaScriptInjectedStream(html));
            } catch (IOException missing) {
                return bridge.getLocalServer().shouldInterceptRequest(request);
            }
        }
        return bridge.getLocalServer().shouldInterceptRequest(request);
    }

    private boolean hasPage(String path) {
        if (path.contains(".") || path.contains("\\")) return false;
        try (InputStream page = bridge.getContext().getAssets().open("public" + path + (path.endsWith("/") ? "" : "/") + "index.html")) {
            return true;
        } catch (IOException missing) {
            return false;
        }
    }
}
