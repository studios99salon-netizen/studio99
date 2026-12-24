-- Only the developer-owned database has a readable archive. The Worker can append.
BEGIN;
DO $$ BEGIN
  IF current_database() <> 'studio99_onboarding' THEN RAISE EXCEPTION 'Wrong database'; END IF;
END $$;
CREATE TABLE IF NOT EXISTS public.attendance_events (
  event_id uuid PRIMARY KEY,
  shift_id bigint NOT NULL CHECK (shift_id > 0),
  employee_id bigint NOT NULL CHECK (employee_id > 0),
  shift_date date NOT NULL,
  action text NOT NULL CHECK (action IN ('in','out','manual','correction')),
  clock_in timestamptz NOT NULL,
  clock_out timestamptz,
  recorded_at timestamptz NOT NULL,
  changed_by bigint NOT NULL CHECK (changed_by > 0),
  previous_in timestamptz,
  previous_out timestamptz,
  CHECK (clock_out IS NULL OR clock_out >= clock_in)
);
CREATE INDEX IF NOT EXISTS employee_event_history
  ON public.attendance_events(employee_id,shift_date DESC,recorded_at DESC);
REVOKE ALL ON public.attendance_events FROM PUBLIC, studio99_signup_writer;
GRANT INSERT ON public.attendance_events TO studio99_signup_writer;
COMMIT;
