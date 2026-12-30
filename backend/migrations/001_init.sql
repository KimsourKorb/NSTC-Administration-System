-- NSTC Administration System — initial schema
-- All timestamps are timestamptz (stored UTC, displayed in Asia/Phnom_Penh).

CREATE EXTENSION IF NOT EXISTS citext;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- ---------------------------------------------------------------- roles & permissions
CREATE TABLE roles (
  id            serial PRIMARY KEY,
  key           text NOT NULL UNIQUE CHECK (key ~ '^[a-z][a-z0-9_]{1,49}$'),
  name_km       text NOT NULL,
  name_en       text NOT NULL,
  description   text,
  scope         text NOT NULL DEFAULT 'department' CHECK (scope IN ('system','department')),
  is_system     boolean NOT NULL DEFAULT false,   -- seeded role: key cannot change, cannot be deleted
  is_protected  boolean NOT NULL DEFAULT false,   -- super admin: permissions cannot be modified at all
  requires_mfa  boolean NOT NULL DEFAULT false,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE permissions (
  id          serial PRIMARY KEY,
  module      text NOT NULL,
  action      text NOT NULL CHECK (action IN ('view','create','edit','delete','approve','export','manage')),
  code        text GENERATED ALWAYS AS (module || '.' || action) STORED UNIQUE,
  description text,
  UNIQUE (module, action)
);

CREATE TABLE role_permissions (
  role_id       integer NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  permission_id integer NOT NULL REFERENCES permissions(id) ON DELETE CASCADE,
  PRIMARY KEY (role_id, permission_id)
);

-- ---------------------------------------------------------------- departments
CREATE TABLE departments (
  id            serial PRIMARY KEY,
  code          citext NOT NULL UNIQUE CHECK (length(code) BETWEEN 2 AND 30),
  name_km       text NOT NULL,
  name_en       text NOT NULL,
  description   text,
  phone         text,
  email         citext,
  address       text,
  manager_id    integer,          -- FK added after users
  admin_id      integer,
  status        text NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive')),
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------- users
CREATE TABLE users (
  id                    serial PRIMARY KEY,
  username              citext NOT NULL UNIQUE CHECK (username ~* '^[a-z0-9._-]{3,50}$'),
  email                 citext NOT NULL UNIQUE,
  full_name_km          text NOT NULL,
  full_name_en          text NOT NULL,
  phone                 text,
  gender                text CHECK (gender IN ('male','female','other')),
  position              text,
  department_id         integer REFERENCES departments(id) ON DELETE SET NULL,
  role_id               integer NOT NULL REFERENCES roles(id),
  status                text NOT NULL DEFAULT 'active' CHECK (status IN ('pending','active','inactive','suspended')),
  password_hash         text NOT NULL,
  password_changed_at   timestamptz NOT NULL DEFAULT now(),
  must_change_password  boolean NOT NULL DEFAULT false,
  mfa_enabled           boolean NOT NULL DEFAULT false,
  mfa_secret_enc        text,                      -- AES-256-GCM, see src/lib/crypto.js
  mfa_pending_secret_enc text,
  mfa_last_step         bigint,                    -- last accepted TOTP step (replay protection)
  failed_login_count    integer NOT NULL DEFAULT 0,
  locked_until          timestamptz,
  photo_key             text,
  preferred_language    text NOT NULL DEFAULT 'km' CHECK (preferred_language IN ('km','en')),
  last_login_at         timestamptz,
  last_login_ip         inet,
  created_by            integer REFERENCES users(id) ON DELETE SET NULL,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX users_role_idx ON users(role_id);
CREATE INDEX users_department_idx ON users(department_id);
CREATE INDEX users_status_idx ON users(status);
CREATE INDEX users_search_idx ON users USING gin ((full_name_en || ' ' || full_name_km || ' ' || username || ' ' || email) gin_trgm_ops);

ALTER TABLE departments
  ADD CONSTRAINT departments_manager_fk FOREIGN KEY (manager_id) REFERENCES users(id) ON DELETE SET NULL,
  ADD CONSTRAINT departments_admin_fk   FOREIGN KEY (admin_id)   REFERENCES users(id) ON DELETE SET NULL;

CREATE TABLE password_history (
  id            bigserial PRIMARY KEY,
  user_id       integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  password_hash text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX password_history_user_idx ON password_history(user_id, created_at DESC);

CREATE TABLE sessions (
  id            bigserial PRIMARY KEY,
  token_hash    bytea NOT NULL UNIQUE,           -- sha256 of the opaque cookie token
  user_id       integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  csrf_token    text NOT NULL,
  mfa_verified  boolean NOT NULL DEFAULT false,
  persistent    boolean NOT NULL DEFAULT false,
  ip            inet,
  user_agent    text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  last_seen_at  timestamptz NOT NULL DEFAULT now(),
  expires_at    timestamptz NOT NULL,
  revoked_at    timestamptz
);
CREATE INDEX sessions_user_idx ON sessions(user_id) WHERE revoked_at IS NULL;

-- ---------------------------------------------------------------- sports, athletes, coaches
CREATE TABLE sports (
  id         serial PRIMARY KEY,
  code       citext NOT NULL UNIQUE,
  name_km    text NOT NULL,
  name_en    text NOT NULL,
  status     text NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE athletes (
  id             serial PRIMARY KEY,
  athlete_code   citext UNIQUE,
  full_name_km   text NOT NULL,
  full_name_en   text NOT NULL,
  gender         text NOT NULL CHECK (gender IN ('male','female')),
  date_of_birth  date,
  national_id    text,
  phone          text,
  address        text,
  department_id  integer REFERENCES departments(id) ON DELETE SET NULL,
  sport_id       integer REFERENCES sports(id) ON DELETE SET NULL,
  coach_id       integer,
  joined_on      date NOT NULL DEFAULT CURRENT_DATE,
  status         text NOT NULL DEFAULT 'active' CHECK (status IN ('pending','active','inactive','archived')),
  photo_key      text,
  attributes     jsonb NOT NULL DEFAULT '{}'::jsonb,   -- flexible per-sport fields
  archived_at    timestamptz,
  created_by     integer REFERENCES users(id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX athletes_department_idx ON athletes(department_id);
CREATE INDEX athletes_sport_idx ON athletes(sport_id);
CREATE INDEX athletes_status_idx ON athletes(status);
CREATE INDEX athletes_gender_idx ON athletes(gender);
CREATE INDEX athletes_joined_idx ON athletes(joined_on);
CREATE INDEX athletes_search_idx ON athletes USING gin ((full_name_en || ' ' || full_name_km || ' ' || coalesce(athlete_code::text,'')) gin_trgm_ops);

CREATE TABLE coaches (
  id             serial PRIMARY KEY,
  coach_code     citext UNIQUE,
  full_name_km   text NOT NULL,
  full_name_en   text NOT NULL,
  gender         text NOT NULL CHECK (gender IN ('male','female')),
  date_of_birth  date,
  phone          text,
  email          citext,
  department_id  integer REFERENCES departments(id) ON DELETE SET NULL,
  sport_id       integer REFERENCES sports(id) ON DELETE SET NULL,
  is_intern      boolean NOT NULL DEFAULT false,
  qualification  text,
  photo_key      text,
  joined_on      date NOT NULL DEFAULT CURRENT_DATE,
  status         text NOT NULL DEFAULT 'active' CHECK (status IN ('pending','active','inactive','archived')),
  attributes     jsonb NOT NULL DEFAULT '{}'::jsonb,
  archived_at    timestamptz,
  created_by     integer REFERENCES users(id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX coaches_department_idx ON coaches(department_id);
CREATE INDEX coaches_status_idx ON coaches(status);
CREATE INDEX coaches_search_idx ON coaches USING gin ((full_name_en || ' ' || full_name_km || ' ' || coalesce(coach_code::text,'')) gin_trgm_ops);

ALTER TABLE athletes ADD CONSTRAINT athletes_coach_fk FOREIGN KEY (coach_id) REFERENCES coaches(id) ON DELETE SET NULL;

-- ---------------------------------------------------------------- licenses & passports
CREATE TABLE documents (
  id               serial PRIMARY KEY,
  holder_type      text NOT NULL CHECK (holder_type IN ('athlete','coach')),
  holder_id        integer NOT NULL,
  doc_type         text NOT NULL CHECK (doc_type IN ('license','passport')),
  doc_number       text NOT NULL,
  issuing_authority text,
  issue_date       date,
  expiry_date      date,
  notes            text,
  file_key         text,          -- path inside the private storage directory, never public
  file_name        text,
  file_mime        text,
  file_size        integer,
  file_sha256      text,
  status           text NOT NULL DEFAULT 'active' CHECK (status IN ('active','revoked')),
  created_by       integer REFERENCES users(id) ON DELETE SET NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  CHECK (expiry_date IS NULL OR issue_date IS NULL OR expiry_date >= issue_date),
  UNIQUE (doc_type, doc_number)
);
CREATE INDEX documents_holder_idx ON documents(holder_type, holder_id);
CREATE INDEX documents_expiry_idx ON documents(expiry_date) WHERE status = 'active';

-- ---------------------------------------------------------------- events & notifications
CREATE TABLE events (
  id               serial PRIMARY KEY,
  title            text NOT NULL,
  description      text,
  category         text NOT NULL DEFAULT 'general' CHECK (category IN ('general','competition','training','meeting')),
  location         text,
  start_at         timestamptz NOT NULL,
  end_at           timestamptz NOT NULL,
  all_day          boolean NOT NULL DEFAULT false,
  department_id    integer REFERENCES departments(id) ON DELETE SET NULL,
  reminder_minutes integer CHECK (reminder_minutes IS NULL OR reminder_minutes BETWEEN 0 AND 43200),
  reminder_sent_at timestamptz,
  created_by       integer REFERENCES users(id) ON DELETE SET NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  CHECK (end_at >= start_at)
);
CREATE INDEX events_range_idx ON events(start_at, end_at);
CREATE INDEX events_reminder_idx ON events(start_at) WHERE reminder_minutes IS NOT NULL AND reminder_sent_at IS NULL;

CREATE TABLE event_participants (
  event_id  integer NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  user_id   integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (event_id, user_id)
);

CREATE TABLE notifications (
  id         bigserial PRIMARY KEY,
  user_id    integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title      text NOT NULL,
  body       text,
  link       text,
  read_at    timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX notifications_user_idx ON notifications(user_id, created_at DESC);

-- ---------------------------------------------------------------- settings
CREATE TABLE settings (
  key          text PRIMARY KEY,
  value        jsonb NOT NULL,
  is_sensitive boolean NOT NULL DEFAULT false,   -- value is encrypted ciphertext; never returned by the API
  updated_by   integer REFERENCES users(id) ON DELETE SET NULL,
  updated_at   timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------- audit log (append-only, hash-chained)
CREATE TABLE audit_logs (
  id           bigserial PRIMARY KEY,
  occurred_at  timestamptz NOT NULL DEFAULT clock_timestamp(),
  user_id      integer,           -- no FK: audit rows must survive user removal
  username     text,
  action       text NOT NULL,
  module       text NOT NULL,
  record_type  text,
  record_id    text,
  outcome      text NOT NULL CHECK (outcome IN ('success','failure','denied')),
  ip           inet,
  user_agent   text,
  details      jsonb NOT NULL DEFAULT '{}'::jsonb,
  prev_hash    text NOT NULL,
  hash         text NOT NULL
);
CREATE INDEX audit_logs_time_idx ON audit_logs(occurred_at DESC);
CREATE INDEX audit_logs_user_idx ON audit_logs(user_id, occurred_at DESC);
CREATE INDEX audit_logs_record_idx ON audit_logs(record_type, record_id);
CREATE INDEX audit_logs_module_idx ON audit_logs(module, action);

CREATE FUNCTION audit_logs_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs is append-only (% blocked)', TG_OP USING ERRCODE = 'insufficient_privilege';
END $$;
CREATE TRIGGER audit_logs_no_update BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION audit_logs_immutable();
CREATE TRIGGER audit_logs_no_truncate BEFORE TRUNCATE ON audit_logs
  FOR EACH STATEMENT EXECUTE FUNCTION audit_logs_immutable();

-- ---------------------------------------------------------------- updated_at maintenance
CREATE FUNCTION touch_updated_at() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN NEW.updated_at := now(); RETURN NEW; END $$;
CREATE TRIGGER roles_touch BEFORE UPDATE ON roles FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
CREATE TRIGGER departments_touch BEFORE UPDATE ON departments FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
CREATE TRIGGER users_touch BEFORE UPDATE ON users FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
CREATE TRIGGER athletes_touch BEFORE UPDATE ON athletes FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
CREATE TRIGGER coaches_touch BEFORE UPDATE ON coaches FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
CREATE TRIGGER documents_touch BEFORE UPDATE ON documents FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
CREATE TRIGGER events_touch BEFORE UPDATE ON events FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
