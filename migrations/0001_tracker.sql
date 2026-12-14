CREATE TABLE settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  study_days INTEGER NOT NULL DEFAULT 67,
  reminder_days INTEGER NOT NULL DEFAULT 67,
  cutoff TEXT NOT NULL DEFAULT '02:00',
  first_time TEXT NOT NULL DEFAULT '19:30',
  follow_time TEXT NOT NULL DEFAULT '22:30',
  first_enabled INTEGER NOT NULL DEFAULT 1,
  follow_enabled INTEGER NOT NULL DEFAULT 1,
  optional_follow INTEGER NOT NULL DEFAULT 1
);
INSERT INTO settings (id) VALUES (1);

CREATE TABLE cutoff_history (
  effective_at INTEGER PRIMARY KEY,
  cutoff TEXT NOT NULL
);
INSERT INTO cutoff_history VALUES (0, '02:00');

CREATE TABLE courses (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  position INTEGER NOT NULL UNIQUE
);
CREATE TABLE lessons (
  id TEXT PRIMARY KEY,
  course_id TEXT NOT NULL REFERENCES courses(id),
  video_id TEXT NOT NULL,
  title TEXT NOT NULL,
  position INTEGER NOT NULL,
  available INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX lesson_order ON lessons(course_id, position);

CREATE TABLE progress (
  lesson_id TEXT PRIMARY KEY REFERENCES lessons(id),
  action_id TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL CHECK (status IN ('completed', 'skipped')),
  happened_at INTEGER NOT NULL,
  study_date TEXT NOT NULL
);
CREATE INDEX day_completions ON progress(study_date) WHERE status = 'completed';

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL
);
CREATE INDEX sessions_expiry ON sessions(expires_at);

CREATE TABLE push_destination (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  endpoint TEXT NOT NULL,
  subscription TEXT NOT NULL,
  registered_at INTEGER NOT NULL
);

CREATE TABLE deliveries (
  id TEXT PRIMARY KEY,
  study_date TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('first', 'follow', 'test')),
  lesson_id TEXT NOT NULL REFERENCES lessons(id),
  due_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('sending', 'sent', 'retry', 'failed', 'expired'))
);
CREATE INDEX deliveries_recent ON deliveries(updated_at DESC);
