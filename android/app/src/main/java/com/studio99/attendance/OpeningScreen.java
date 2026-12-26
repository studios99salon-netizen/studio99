package com.studio99.attendance;

import android.animation.Animator;
import android.animation.AnimatorListenerAdapter;
import android.animation.ValueAnimator;
import android.app.Activity;
import android.graphics.Canvas;
import android.graphics.ColorFilter;
import android.graphics.Paint;
import android.graphics.PixelFormat;
import android.graphics.RectF;
import android.graphics.drawable.Drawable;
import android.view.View;
import android.view.animation.PathInterpolator;
import androidx.core.content.ContextCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsControllerCompat;

/**
 * The second half of the opening. Android's launch screen hands over to this sheet, which looks the same and covers the
 * whole window while the first screen loads behind it. It then shrinks into that screen's main card.
 * Drawn natively, so web work during start-up cannot make it stutter.
 */
final class OpeningScreen extends Drawable {
    private static final long SHRINK_MS = 680;
    /** Opens anyway if the page never reports in, such as when it failed to load. */
    private static final long GIVE_UP_MS = 6000;

    private final View window;
    private final WindowInsetsControllerCompat bars;
    private final Drawable mark;
    private final int markSize;
    private final float cornerOnLeave;
    private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final RectF sheet = new RectF();
    private final Runnable giveUp = () -> finish(null, 0);
    private final View.OnLayoutChangeListener resize;
    private RectF target;
    private float targetRadius;
    private float shrink;
    private float fade;
    private boolean finishing;
    /** The page under the sheet is blue too, so the bars keep their white icons once it lifts. */
    private boolean blueBelow;

    OpeningScreen(Activity activity) {
        window = activity.getWindow().getDecorView();
        bars = WindowCompat.getInsetsController(activity.getWindow(), window);
        float density = activity.getResources().getDisplayMetrics().density;
        mark = ContextCompat.getDrawable(activity, R.drawable.opening_mark);
        markSize = Math.round(288 * density);
        cornerOnLeave = 40 * density;
        paint.setColor(ContextCompat.getColor(activity, R.color.opening));
        resize = (v, l, t, r, b, ol, ot, or, ob) -> setBounds(0, 0, r - l, b - t);
        setBounds(0, 0, window.getWidth(), window.getHeight());
        window.addOnLayoutChangeListener(resize);
        window.getOverlay().add(this);
        window.postDelayed(giveUp, GIVE_UP_MS);
    }

    /** White clock and battery on the blue sheet, dark ones on the app's grey. */
    void lightBars(boolean onBlue) {
        bars.setAppearanceLightStatusBars(!onBlue);
        bars.setAppearanceLightNavigationBars(!onBlue);
    }

    void setBlueBelow(boolean blue) {
        blueBelow = blue;
        if (finishing) lightBars(blue);
    }

    boolean covering() { return !finishing; }

    /** @param card where the main card sits in the window, or null to lift the sheet off the top. */
    void finish(RectF card, float radius) {
        if (finishing) return;
        finishing = true;
        window.removeCallbacks(giveUp);
        target = card;
        targetRadius = radius;
        if (!ValueAnimator.areAnimatorsEnabled()) { done(); return; }
        ValueAnimator animator = ValueAnimator.ofFloat(0, 1);
        animator.setDuration(SHRINK_MS);
        animator.setInterpolator(null);
        PathInterpolator ease = new PathInterpolator(.6f, 0, .1f, 1);
        animator.addUpdateListener(a -> {
            float t = a.getAnimatedFraction();
            // The sheet lands at 85%; the rest lets the card's own words show through.
            shrink = ease.getInterpolation(Math.min(1, t / .85f));
            fade = card == null ? 0 : Math.max(0, (t - .72f) / .28f);
            if (shrink > .25f) lightBars(blueBelow);
            invalidateSelf();
        });
        animator.addListener(new AnimatorListenerAdapter() {
            @Override public void onAnimationEnd(Animator animation) { done(); }
        });
        animator.start();
    }

    private void done() {
        lightBars(blueBelow);
        window.removeOnLayoutChangeListener(resize);
        window.getOverlay().remove(this);
    }

    @Override public void draw(Canvas canvas) {
        float w = getBounds().width(), h = getBounds().height();
        if (target == null) sheet.set(0, 0, w, h * (1 - shrink) - 1);
        else sheet.set(target.left * shrink, target.top * shrink, w + (target.right - w) * shrink, h + (target.bottom - h) * shrink);
        if (sheet.bottom <= 0) return;
        float corner = target == null ? cornerOnLeave : cornerOnLeave + (targetRadius - cornerOnLeave) * shrink;
        // Square while it fills the screen, round as soon as it leaves the edges.
        corner *= Math.min(1, shrink * 12);
        paint.setAlpha(Math.round(255 * (1 - fade)));
        if (target == null) canvas.drawRoundRect(0, -corner * 2, w, sheet.bottom, corner, corner, paint);
        else canvas.drawRoundRect(sheet, corner, corner, paint);

        float markAlpha = 1 - Math.min(1, shrink / .45f);
        if (markAlpha <= 0) return;
        float scale = 1 - .35f * shrink;
        canvas.save();
        canvas.translate(sheet.centerX(), sheet.centerY());
        canvas.scale(scale, scale);
        mark.setBounds(-markSize / 2, -markSize / 2, markSize / 2, markSize / 2);
        mark.setAlpha(Math.round(255 * markAlpha));
        mark.draw(canvas);
        canvas.restore();
    }

    @Override public void setAlpha(int alpha) { }
    @Override public void setColorFilter(ColorFilter filter) { }
    @Override public int getOpacity() { return PixelFormat.TRANSLUCENT; }
}
