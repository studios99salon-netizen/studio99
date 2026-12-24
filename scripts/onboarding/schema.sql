-- Run as the owner of the separate studio99_onboarding database only.
DO $$ BEGIN
  IF current_database() <> 'studio99_onboarding' THEN RAISE EXCEPTION 'Wrong database'; END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.employee_onboarding (
  employee_id bigint PRIMARY KEY CHECK (employee_id > 0),
  full_name text NOT NULL CHECK (length(btrim(full_name)) BETWEEN 1 AND 100),
  age_at_signup smallint NOT NULL CHECK (age_at_signup BETWEEN 14 AND 100),
  gender text NOT NULL CHECK (gender IN ('female','male','other')),
  registered_at timestamptz NOT NULL
);
REVOKE ALL ON DATABASE studio99_onboarding FROM PUBLIC;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
REVOKE ALL ON public.employee_onboarding FROM PUBLIC;
GRANT CONNECT ON DATABASE studio99_onboarding TO studio99_signup_writer;
GRANT USAGE ON SCHEMA public TO studio99_signup_writer;
GRANT INSERT ON public.employee_onboarding TO studio99_signup_writer;
