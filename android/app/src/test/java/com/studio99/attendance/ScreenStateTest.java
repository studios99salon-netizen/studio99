package com.studio99.attendance;

import static org.junit.Assert.*;

import org.junit.Test;

public class ScreenStateTest {
    private final ScreenState state = new ScreenState();

    private void move(String id) {
        state.staged = id;
        state.start();
    }

    @Test public void movesToDownloadedScreensWhenTheAppOpens() {
        move("a");
        assertEquals("a", state.current);
        assertTrue(state.trial);
        state.confirm();
        for (int i = 0; i < 10; i++) state.start();
        assertEquals("a", state.current);
    }

    @Test public void undoesScreensThatNeverStartAndNeverTakesThemAgain() {
        move("good");
        state.confirm();
        move("bad");
        for (int i = 1; i < ScreenState.MAX_STARTS; i++) state.start();
        assertEquals("bad", state.current);
        state.start();
        assertEquals("good", state.current);
        assertFalse(state.wants("bad"));
        assertTrue(state.wants("fixed"));
    }

    @Test public void screensOnTrialAreNoFallback() {
        move("good");
        state.confirm();
        move("bad");
        move("worse");
        assertTrue(state.undo());
        assertEquals("good", state.current);
    }

    @Test public void workingScreensAreNeverUndone() {
        move("a");
        state.confirm();
        assertFalse(state.undo());
        assertEquals("a", state.current);
    }

    @Test public void canGoBackToTheScreensInTheApk() {
        move("a");
        state.confirm();
        assertTrue(state.wants(ScreenState.APK));
        move(ScreenState.APK);
        assertFalse(state.trial);
        assertEquals(ScreenState.APK, state.current);
    }
}
