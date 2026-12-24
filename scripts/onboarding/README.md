# Employee registration

The production environment secret `ONBOARDING_DATABASE_URL` points to the separate Neon database `studio99_onboarding` in the Studio99 project. It uses `studio99_signup_writer`, a login with insert access only. Supply the URL through the GitHub production environment. The deploy workflow adds it to the Worker version without exposing it to the client build.

The table is provisioned once using `schema.sql` as database owner after creating the writer role. Only newly registered profiles are marked for delivery. The nightly maintenance job retries pending deliveries, up to 25 per run. Duplicate employee IDs are ignored. The age is calculated for the year of registration. Sign-in, demo and tour replay do not create records.

The separate table is a signup snapshot. Changes or deletions in the main HR profile do not change it. Include this database in staff data access and deletion procedures.

## Attendance archive

Apply `attendance.sql` as the owner of the same separate database. In the Neon SQL Editor select the main branch, database `studio99_onboarding` and owner role. Use these queries to review signups and attendance, including the previous times on corrections.

```sql
SELECT employee_id, full_name, age_at_signup, gender, registered_at
FROM public.employee_onboarding ORDER BY registered_at DESC LIMIT 100;

SELECT employee_id, shift_id, shift_date, action, clock_in, clock_out,
       previous_in, previous_out, changed_by, recorded_at
FROM public.attendance_events ORDER BY recorded_at DESC LIMIT 100;
```

Timestamps include the time zone. Shift dates follow the salon calendar. The archive starts with new events after deployment. Each punch, manual addition or correction queues an event in the same transaction. The Worker appends it in the background and retries up to 1,000 pending events nightly. Check Worker logs for `attendance.archive_pending`. The seven-day employee view uses the operational database. Its display window does not delete archive entries. Include both tables and pending deliveries in privacy and deletion reviews.
