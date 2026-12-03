-- Attendance that an admin or branch manager records by hand when someone could not clock in themselves (a dead phone,
-- no GPS, a face check that would not pass). It has no selfie or location fix, its reason is kept in the audit log,
-- and every screen and export marks it as added by hand. Additive only, so it is safe to apply to a live database.
ALTER TABLE attendance ADD COLUMN source TEXT NOT NULL DEFAULT 'selfie' CHECK (source IN ('selfie', 'manual'));
