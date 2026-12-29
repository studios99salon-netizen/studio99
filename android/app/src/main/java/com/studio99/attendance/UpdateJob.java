package com.studio99.attendance;

import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;

/** Looks for updates while the app is closed: every few hours, and a while after someone leaves the app. */
public class UpdateJob extends JobService {
    private static final int REGULAR = 1, AFTER_USE = 2;
    private static final long EVERY_MS = 6 * 3600_000L, AFTER_USE_MS = 15 * 60_000L;

    private static JobInfo.Builder job(Context context, int id) {
        return new JobInfo.Builder(id, new ComponentName(context, UpdateJob.class)).setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY);
    }

    static void schedule(Context context) {
        JobScheduler jobs = context.getSystemService(JobScheduler.class);
        // Asking again would restart the wait.
        if (jobs.getPendingJob(REGULAR) == null) jobs.schedule(job(context, REGULAR).setPeriodic(EVERY_MS).setPersisted(true).build());
    }

    static void left(Context context) {
        context.getSystemService(JobScheduler.class).schedule(job(context, AFTER_USE).setMinimumLatency(AFTER_USE_MS).build());
    }

    @Override
    public boolean onStartJob(JobParameters params) {
        new Thread(() -> {
            Screens.get(this).check();
            SilentInstall.check(this);
            jobFinished(params, false);
        }, "studio99-updates").start();
        return true;
    }

    @Override
    public boolean onStopJob(JobParameters params) { return true; }
}
