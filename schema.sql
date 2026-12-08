BEGIN;

CREATE TABLE IF NOT EXISTS app_user (
  id uuid PRIMARY KEY,
  name varchar(80) NOT NULL CHECK (length(trim(name)) > 0),
  email varchar(254) NOT NULL UNIQUE CHECK (email = lower(email)),
  password_hash text NOT NULL
);

ALTER TABLE app_user ADD COLUMN IF NOT EXISTS role text NOT NULL
  DEFAULT 'patient' CHECK (role IN ('patient', 'doctor'));
ALTER TABLE app_user ADD COLUMN IF NOT EXISTS report_revision bigint NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS doctor_patient (
  doctor_id uuid NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  patient_id uuid NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  PRIMARY KEY (doctor_id, patient_id),
  CHECK (doctor_id <> patient_id)
);
CREATE INDEX IF NOT EXISTS doctor_patient_patient_idx ON doctor_patient(patient_id);

CREATE TABLE IF NOT EXISTS reading_reminder (
  patient_id uuid NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  reading_date date NOT NULL,
  reading_count smallint NOT NULL CHECK (reading_count BETWEEN 0 AND 3),
  logged_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (patient_id, reading_date)
);

CREATE TABLE IF NOT EXISTS app_session (
  token_hash char(64) PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS app_session_expires ON app_session(expires_at);

CREATE TABLE IF NOT EXISTS reading (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  reading_date date NOT NULL,
  slot smallint NOT NULL CHECK (slot BETWEEN 1 AND 4),
  value_mg_dl smallint NOT NULL CHECK (value_mg_dl BETWEEN 40 AND 600),
  CONSTRAINT reading_one_per_slot UNIQUE (user_id, reading_date, slot)
);

CREATE INDEX IF NOT EXISTS reading_daily_count ON reading(reading_date, user_id);

CREATE OR REPLACE FUNCTION sweety_advance_report_revision() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    UPDATE app_user SET report_revision = report_revision + 1 WHERE id = OLD.user_id;
  ELSIF TG_OP = 'UPDATE' THEN
    UPDATE app_user SET report_revision = report_revision + 1
    WHERE id IN (OLD.user_id, NEW.user_id);
  ELSE
    UPDATE app_user SET report_revision = report_revision + 1 WHERE id = NEW.user_id;
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS reading_report_revision ON reading;
CREATE TRIGGER reading_report_revision
AFTER INSERT OR UPDATE OR DELETE ON reading
FOR EACH ROW EXECUTE FUNCTION sweety_advance_report_revision();

COMMIT;
