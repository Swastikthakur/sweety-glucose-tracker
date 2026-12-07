BEGIN;

CREATE TABLE IF NOT EXISTS app_user (
  id uuid PRIMARY KEY,
  name varchar(80) NOT NULL CHECK (length(trim(name)) > 0),
  email varchar(254) NOT NULL UNIQUE CHECK (email = lower(email)),
  password_hash text NOT NULL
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

COMMIT;
