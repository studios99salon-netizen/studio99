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
        Screens screens = Screens.get(bridge.getContext());
        if (screens.downloaded() && !path.startsWith("/_capacitor_") && !path.equals("/cordova.js")) return downloaded(screens, request, path);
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

    /** The same answers as below, from the downloaded screens. */
    private WebResourceResponse downloaded(Screens screens, WebResourceRequest request, String path) {
        boolean page = path.endsWith("/") || !path.substring(path.lastIndexOf('/') + 1).contains(".");
        String file = path.substring(1);
        if (page) file += (file.isEmpty() || file.endsWith("/") ? "" : "/") + "index.html";
        if ("HEAD".equals(request.getMethod())) {
            return screens.has(file) ? answer("text/html", 200, "OK", new ByteArrayInputStream(new byte[0])) : null;
        }
        if (!"GET".equals(request.getMethod())) return null;
        // An unknown address opens the app, as Capacitor does.
        if (page && !screens.has(file)) file = "index.html";
        try {
            InputStream body = screens.open(file);
            boolean html = file.endsWith(".html");
            return answer(type(file), 200, "OK", html ? bridge.getLocalServer().getJavaScriptInjectedStream(body) : body);
        } catch (IOException missing) {
            return answer("text/plain", 404, "Not Found", new ByteArrayInputStream(new byte[0]));
        }
    }

    private static WebResourceResponse answer(String type, int status, String reason, InputStream body) {
        return new WebResourceResponse(type, "UTF-8", status, reason, Collections.singletonMap("Cache-Control", "no-cache"), body);
    }

    private static String type(String file) {
        switch (Screens.extension(file)) {
            case ".html": return "text/html";
            case ".js": return "text/javascript";
            case ".css": return "text/css";
            case ".json": return "application/json";
            case ".txt": return "text/plain";
            case ".wasm": return "application/wasm";
            case ".woff2": return "font/woff2";
            case ".png": return "image/png";
            case ".webp": return "image/webp";
            case ".jpg": return "image/jpeg";
            case ".svg": return "image/svg+xml";
            case ".ico": return "image/x-icon";
            case ".webmanifest": return "application/manifest+json";
            default: return "application/octet-stream";
        }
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
