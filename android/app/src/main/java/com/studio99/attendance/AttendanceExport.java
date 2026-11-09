package com.studio99.attendance;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;

@CapacitorPlugin(name = "AttendanceExport")
public class AttendanceExport extends Plugin {
    @PluginMethod
    public void saveCsv(PluginCall call) {
        String filename = call.getString("filename", "");
        if (!filename.matches("attendance-\\d{4}-\\d{2}-\\d{2}-to-\\d{4}-\\d{2}-\\d{2}\\.csv")
            || call.getString("csv") == null) {
            call.reject("Invalid attendance export.");
            return;
        }
        Intent picker = new Intent(Intent.ACTION_CREATE_DOCUMENT)
            .addCategory(Intent.CATEGORY_OPENABLE)
            .setType("text/csv")
            .putExtra(Intent.EXTRA_TITLE, filename);
        startActivityForResult(call, picker, "saveToDocument");
    }

    @ActivityCallback
    private void saveToDocument(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK) {
            call.resolve();
            return;
        }
        Intent data = result.getData();
        Uri destination = data == null ? null : data.getData();
        if (destination == null) {
            call.reject("Could not open the selected file.");
            return;
        }
        execute(() -> {
            try (OutputStream output = getContext().getContentResolver().openOutputStream(destination, "wt")) {
                if (output == null) throw new IOException("No output stream");
                output.write(call.getString("csv", "").getBytes(StandardCharsets.UTF_8));
            } catch (IOException | SecurityException failure) {
                call.reject("Could not save the attendance file.");
                return;
            }
            call.resolve();
        });
    }
}
