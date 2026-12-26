package com.studio99.attendance;

import android.graphics.RectF;
import android.view.View;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** The page says its first screen is ready and where the main card is (components/Opening.tsx). */
@CapacitorPlugin(name = "Opening")
public class Opening extends Plugin {
    @PluginMethod
    public void finish(PluginCall call) {
        Float x = call.getFloat("x"), y = call.getFloat("y"), width = call.getFloat("width"), height = call.getFloat("height");
        float radius = call.getFloat("radius", 0f);
        getActivity().runOnUiThread(() -> {
            RectF card = null;
            float density = getActivity().getResources().getDisplayMetrics().density;
            if (x != null && y != null && width != null && height != null) {
                View web = getBridge().getWebView();
                int[] at = new int[2];
                web.getLocationInWindow(at);
                float left = at[0] + x * density, top = at[1] + y * density;
                card = new RectF(left, top, left + width * density, top + height * density);
            }
            ((MainActivity) getActivity()).finishOpening(card, radius * density);
            call.resolve();
        });
    }

    /** A full blue screen is up, or gone (src/blue-screen.ts). */
    @PluginMethod
    public void bars(PluginCall call) {
        boolean blue = call.getBoolean("blue", false);
        getActivity().runOnUiThread(() -> {
            ((MainActivity) getActivity()).setBlue(blue);
            call.resolve();
        });
    }
}
