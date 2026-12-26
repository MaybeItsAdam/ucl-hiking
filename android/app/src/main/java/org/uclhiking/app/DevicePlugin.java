package org.uclhiking.app;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.provider.CalendarContract;
import android.provider.CalendarContract.Events;
import android.provider.DocumentsContract;
import android.webkit.WebView;
import androidx.activity.OnBackPressedCallback;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.WebViewListener;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;

/**
 * The parts of the phone the web view can't reach by itself. Called from
 * src/lib/device.ts; the iPhone twin (addEvent only) is DevicePlugin.swift.
 */
@CapacitorPlugin(name = "HikingDevice")
public class DevicePlugin extends Plugin {

    // The file waiting for the member to choose where it goes. Held here rather
    // than in the saved call, so personal data never goes into saved state.
    private byte[] pendingFile = null;

    private OnBackPressedCallback leave = null;

    /**
     * Back on the bundled "you're offline" page leaves the app. That page has no
     * Capacitor bridge to listen with, so Back would go to the page that just
     * failed, or do nothing.
     */
    @Override
    public void load() {
        getBridge().addWebViewListener(new WebViewListener() {
            @Override
            public void onPageStarted(WebView view) {
                String errorUrl = getBridge().getErrorUrl();
                boolean offline = errorUrl != null && view.getUrl() != null && view.getUrl().startsWith(errorUrl);
                if (leave == null) {
                    if (!offline) return;
                    // Added late, so it's asked before the App plugin's.
                    leave = new OnBackPressedCallback(true) {
                        @Override
                        public void handleOnBackPressed() {
                            getActivity().moveTaskToBack(true);
                        }
                    };
                    getActivity().getOnBackPressedDispatcher().addCallback(getActivity(), leave);
                }
                leave.setEnabled(offline);
            }
        });
    }

    /**
     * Opens the phone's calendar app on a new event, filled in. The member saves
     * it (or not) there, so the app needs no calendar permission.
     */
    @PluginMethod
    public void addEvent(PluginCall call) {
        // optLong, as getDouble skips whole numbers this big.
        long start = call.getData().optLong("start");
        long end = call.getData().optLong("end");
        if (start == 0 || end == 0) {
            call.reject("This event has no date.");
            return;
        }
        Intent intent = new Intent(Intent.ACTION_INSERT)
            .setData(Events.CONTENT_URI)
            .putExtra(CalendarContract.EXTRA_EVENT_BEGIN_TIME, start)
            .putExtra(CalendarContract.EXTRA_EVENT_END_TIME, end)
            .putExtra(CalendarContract.EXTRA_EVENT_ALL_DAY, call.getBoolean("allDay", false))
            .putExtra(Events.TITLE, call.getString("title"))
            .putExtra(Events.EVENT_LOCATION, call.getString("location"))
            .putExtra(Events.DESCRIPTION, call.getString("notes"));
        try {
            getActivity().startActivity(intent);
            call.resolve();
        } catch (ActivityNotFoundException e) {
            call.reject("No calendar app on this phone.");
        }
    }

    /** The system "save file" screen: the member chooses where the file goes. No copy is kept. */
    @PluginMethod
    public void saveFile(PluginCall call) {
        String name = call.getString("name");
        String data = call.getString("data");
        if (name == null || data == null) {
            call.reject("Nothing to save.");
            return;
        }
        pendingFile = data.getBytes(StandardCharsets.UTF_8);
        call.getData().remove("data");
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT)
            .addCategory(Intent.CATEGORY_OPENABLE)
            .setType(call.getString("mimeType", "application/octet-stream"))
            .putExtra(Intent.EXTRA_TITLE, name);
        try {
            startActivityForResult(call, intent, "fileChosen");
        } catch (ActivityNotFoundException e) {
            pendingFile = null;
            call.reject("This phone has nowhere to save files.");
        }
    }

    @ActivityCallback
    private void fileChosen(PluginCall call, ActivityResult result) {
        byte[] data = pendingFile;
        pendingFile = null;
        if (call == null) return;
        Intent chosen = result.getData();
        Uri target = chosen == null ? null : chosen.getData();
        if (result.getResultCode() != Activity.RESULT_OK || target == null) {
            call.resolve(new JSObject().put("saved", false));
            return;
        }
        // Android closed the app's process while the save screen was up.
        if (data == null) {
            discard(target);
            call.reject("The file wasn't saved. Try again.");
            return;
        }
        try (OutputStream out = getContext().getContentResolver().openOutputStream(target, "wt")) {
            if (out == null) throw new IOException("no stream");
            out.write(data);
            out.flush();
        } catch (IOException | SecurityException e) {
            // Never leave a file that stops part way through.
            discard(target);
            call.reject("The file wasn't saved. Try again.");
            return;
        }
        call.resolve(new JSObject().put("saved", true));
    }

    private void discard(Uri target) {
        try {
            DocumentsContract.deleteDocument(getContext().getContentResolver(), target);
        } catch (Exception ignored) {
            // The provider doesn't allow it; the member is told the save failed.
        }
    }

    /**
     * Whether any app opens this kind of link. The page asks about "webcal" and
     * then follows the link itself, so the private address never comes here.
     * The scheme has to be listed under <queries> in the manifest.
     */
    @PluginMethod
    public void canOpen(PluginCall call) {
        String scheme = call.getString("scheme");
        Intent view = new Intent(Intent.ACTION_VIEW, Uri.parse(scheme + "://example.invalid/"));
        boolean found = view.resolveActivity(getContext().getPackageManager()) != null;
        call.resolve(new JSObject().put("value", found));
    }
}
