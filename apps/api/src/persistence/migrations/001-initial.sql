-- D13 schema: six STRICT domain tables. SQLite's JSON functions stop at an
-- embedded NUL, so every JSON column rejects a raw NUL first.
-- The migration ledger is created by the
-- migration runner. Capability-specific typing and enum membership are domain
-- rules; the database enforces shape, scalar range and presence.

CREATE TABLE plans (
  id TEXT NOT NULL PRIMARY KEY,
  name TEXT NOT NULL UNIQUE
) STRICT;

CREATE TABLE capabilities (
  key TEXT NOT NULL PRIMARY KEY,
  type TEXT NOT NULL CHECK (type IN ('boolean', 'integer', 'enum')),
  enum_options TEXT,
  description TEXT,
  CHECK (
    CASE
      WHEN type <> 'enum' THEN enum_options IS NULL
      WHEN enum_options IS NULL THEN 0
      WHEN instr(enum_options, char(0)) > 0 THEN 0
      WHEN NOT json_valid(enum_options) THEN 0
      WHEN json_type(enum_options) <> 'array' THEN 0
      ELSE json_array_length(enum_options) > 0
    END
  )
) STRICT;

CREATE TABLE accounts (
  id TEXT NOT NULL PRIMARY KEY,
  name TEXT NOT NULL,
  plan_id TEXT NOT NULL REFERENCES plans (id) ON UPDATE RESTRICT ON DELETE RESTRICT
) STRICT;

CREATE INDEX accounts_by_name ON accounts (name COLLATE NOCASE, id);

-- A benefit is canonical JSON text: true, a safe integer from 0, or a string.
CREATE TABLE plan_grants (
  plan_id TEXT NOT NULL REFERENCES plans (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  capability_key TEXT NOT NULL
    REFERENCES capabilities (key) ON UPDATE RESTRICT ON DELETE RESTRICT,
  value TEXT NOT NULL CHECK (
    CASE
      WHEN instr(value, char(0)) > 0 THEN 0
      WHEN NOT json_valid(value) THEN 0
      WHEN value <> trim(value, char(9, 10, 13, 32)) THEN 0
      WHEN json_type(value) = 'true' THEN 1
      WHEN json_type(value) = 'text' THEN 1
      WHEN json_type(value) = 'integer' THEN
        substr(value, 1, 1) <> '-' AND json_extract(value, '$') <= 9007199254740991
      ELSE 0
    END
  ),
  revision INTEGER NOT NULL CHECK (revision BETWEEN 0 AND 9007199254740991),
  PRIMARY KEY (plan_id, capability_key)
) STRICT;

CREATE TABLE account_overrides (
  account_id TEXT NOT NULL REFERENCES accounts (id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  capability_key TEXT NOT NULL
    REFERENCES capabilities (key) ON UPDATE RESTRICT ON DELETE RESTRICT,
  effect TEXT NOT NULL CHECK (effect IN ('grant', 'revoke')),
  value TEXT,
  revision INTEGER NOT NULL CHECK (revision BETWEEN 0 AND 9007199254740991),
  PRIMARY KEY (account_id, capability_key),
  CHECK (
    CASE
      WHEN effect = 'revoke' THEN value IS NULL
      WHEN value IS NULL THEN 0
      WHEN instr(value, char(0)) > 0 THEN 0
      WHEN NOT json_valid(value) THEN 0
      WHEN value <> trim(value, char(9, 10, 13, 32)) THEN 0
      WHEN json_type(value) = 'true' THEN 1
      WHEN json_type(value) = 'text' THEN 1
      WHEN json_type(value) = 'integer' THEN
        substr(value, 1, 1) <> '-' AND json_extract(value, '$') <= 9007199254740991
      ELSE 0
    END
  )
) STRICT;

-- AUTOINCREMENT: committed IDs are never reused (I3).
CREATE TABLE policy_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT CHECK (id BETWEEN 1 AND 9007199254740991),
  at TEXT NOT NULL,
  actor TEXT,
  subject_kind TEXT NOT NULL CHECK (subject_kind IN ('plan', 'account')),
  subject_id TEXT NOT NULL,
  capability_key TEXT NOT NULL
    REFERENCES capabilities (key) ON UPDATE RESTRICT ON DELETE RESTRICT,
  operation TEXT NOT NULL CHECK (operation IN ('create', 'update', 'delete')),
  "before" TEXT CHECK (
    CASE
      WHEN "before" IS NULL THEN 1
      WHEN instr("before", char(0)) > 0 THEN 0
      WHEN NOT json_valid("before") THEN 0
      ELSE json_type("before") = 'object'
    END
  ),
  "after" TEXT CHECK (
    CASE
      WHEN "after" IS NULL THEN 1
      WHEN instr("after", char(0)) > 0 THEN 0
      WHEN NOT json_valid("after") THEN 0
      ELSE json_type("after") = 'object'
    END
  ),
  reason TEXT,
  CHECK (
    CASE operation
      WHEN 'create' THEN "before" IS NULL AND "after" IS NOT NULL
      WHEN 'update' THEN "before" IS NOT NULL AND "after" IS NOT NULL
      WHEN 'delete' THEN "before" IS NOT NULL AND "after" IS NULL
      ELSE 0
    END
  )
) STRICT;

CREATE INDEX policy_history_by_subject ON policy_history (subject_kind, subject_id, id);

-- History is append-only for the application. REPLACE is covered only because
-- every connection enables recursive_triggers.
CREATE TRIGGER policy_history_no_update BEFORE UPDATE ON policy_history
BEGIN
  SELECT RAISE(ABORT, 'policy_history is append-only');
END;

CREATE TRIGGER policy_history_no_delete BEFORE DELETE ON policy_history
BEGIN
  SELECT RAISE(ABORT, 'policy_history is append-only');
END;

-- I3: IDs only grow. The application never supplies one; this also refuses a
-- hand-written ID below the latest.
CREATE TRIGGER policy_history_ids_increase AFTER INSERT ON policy_history
WHEN NEW.id < (SELECT max(id) FROM policy_history)
BEGIN
  SELECT RAISE(ABORT, 'policy_history IDs must increase');
END;

