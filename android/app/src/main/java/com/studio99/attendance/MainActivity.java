package com.studio99.attendance;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

/** Every page comes from the live site (server.url in capacitor.config.json). The APK holds only the "No connection" page. */
public class MainActivity extends BridgeActivity {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(AttendanceExport.class);
        registerPlugin(AppUpdater.class);
        super.onCreate(savedInstanceState);
    }
}
