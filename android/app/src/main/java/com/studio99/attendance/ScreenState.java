package com.studio99.attendance;

import java.util.ArrayList;
import java.util.List;

/**
 * Which copy of the screens the app shows, and what it falls back to. Plain Java, so the rules can be unit tested.
 * A downloaded copy is on trial until the page reports that it works. One that never does is undone and never used again.
 */
final class ScreenState {
    /** The screens packed in the APK. They always work, so they are the last thing to fall back to. */
    static final String APK = "apk";
    /** Starts a copy gets before it counts as broken. Leaving the app straight after opening it uses one up. */
    static final int MAX_STARTS = 3;
    private static final int KEEP_BROKEN = 20;

    String current = APK;
    String previous = APK;
    /** Downloaded and complete, waiting for a good moment. */
    String staged;
    boolean trial;
    int starts;
    final List<String> broken = new ArrayList<>();

    /** The app opens, or comes back after a while. Moves to a waiting copy. */
    void start() {
        if (staged != null) {
            // One that was still on trial never proved itself, so it is no fallback.
            if (!trial) previous = current;
            current = staged;
            staged = null;
            trial = !APK.equals(current);
            starts = 1;
        } else if (trial && ++starts > MAX_STARTS) {
            undo();
        }
    }

    /** The page has been up for a few seconds without crashing. */
    void confirm() {
        trial = false;
        starts = 0;
    }

    /** Puts the last working copy back. Returns whether anything changed. */
    boolean undo() {
        if (!trial) return false;
        broken.remove(current);
        broken.add(current);
        if (broken.size() > KEEP_BROKEN) broken.remove(0);
        current = previous;
        previous = APK;
        trial = false;
        starts = 0;
        return true;
    }

    /** Whether a published copy is worth downloading. Going back to an older one is fine: that is how a release is undone. */
    boolean wants(String id) {
        return !id.equals(current) && !id.equals(staged) && !broken.contains(id);
    }
}
