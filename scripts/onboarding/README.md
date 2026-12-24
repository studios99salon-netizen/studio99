# Employee registration

The production environment secret `ONBOARDING_DATABASE_URL` points to the separate Neon database `studio99_onboarding` in the Studio99 project. It uses `studio99_signup_writer`, a login with insert access only. Supply the URL through the GitHub production environment. The deploy workflow adds it to the Worker version without exposing it to the client build.

The table is provisioned once using `schema.sql` as database owner after creating the writer role. Only newly registered profiles are marked for delivery. The nightly maintenance job retries pending deliveries, up to 25 per run. Duplicate employee IDs are ignored. The age is calculated for the year of registration. Sign-in, demo and tour replay do not create records.

The separate table is a signup snapshot. Changes or deletions in the main HR profile do not change it. Include this database in staff data access and deletion procedures.
