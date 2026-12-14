-- Reserve the existing tracker for the verified owner. Bind the Google subject on sign-in.
CREATE TABLE accounts (
  account TEXT PRIMARY KEY, subject TEXT UNIQUE, email TEXT,
  suspended INTEGER NOT NULL DEFAULT 0, passed INTEGER NOT NULL DEFAULT 0
);
INSERT INTO accounts(account) VALUES ('owner');
CREATE TABLE controls (id INTEGER PRIMARY KEY CHECK(id=1), signup INTEGER NOT NULL, tests INTEGER NOT NULL);
INSERT INTO controls VALUES(1,1,1);
CREATE TABLE limits (bucket TEXT PRIMARY KEY, expires INTEGER NOT NULL, hits INTEGER NOT NULL);
CREATE INDEX limits_expiry ON limits(expires);
ALTER TABLE sessions ADD COLUMN account TEXT NOT NULL DEFAULT 'owner';

ALTER TABLE settings RENAME TO previous_settings;
CREATE TABLE settings (
 account TEXT PRIMARY KEY REFERENCES accounts(account),
 study_days INTEGER NOT NULL DEFAULT 67, reminder_days INTEGER NOT NULL DEFAULT 67,
 cutoff TEXT NOT NULL DEFAULT '02:00', first_time TEXT NOT NULL DEFAULT '19:30', follow_time TEXT NOT NULL DEFAULT '22:30',
 first_enabled INTEGER NOT NULL DEFAULT 1, follow_enabled INTEGER NOT NULL DEFAULT 1, optional_follow INTEGER NOT NULL DEFAULT 1
);
INSERT INTO settings SELECT 'owner',study_days,reminder_days,cutoff,first_time,follow_time,first_enabled,follow_enabled,optional_follow FROM previous_settings;
DROP TABLE previous_settings;

ALTER TABLE cutoff_history RENAME TO previous_cutoffs;
CREATE TABLE cutoff_history (account TEXT REFERENCES accounts(account), effective_at INTEGER, cutoff TEXT NOT NULL, PRIMARY KEY(account,effective_at));
INSERT INTO cutoff_history SELECT 'owner',* FROM previous_cutoffs;
DROP TABLE previous_cutoffs;

ALTER TABLE progress RENAME TO previous_progress;
CREATE TABLE progress (
 account TEXT NOT NULL REFERENCES accounts(account), lesson_id TEXT NOT NULL REFERENCES lessons(id),
 action_id TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('completed','skipped')),
 happened_at INTEGER NOT NULL, study_date TEXT NOT NULL,
 homework TEXT CHECK(length(homework) BETWEEN 1 AND 1000), confirmed INTEGER NOT NULL DEFAULT 0,
 revision TEXT, PRIMARY KEY(account,lesson_id), UNIQUE(account,action_id)
);
INSERT INTO progress(account,lesson_id,action_id,status,happened_at,study_date) SELECT 'owner',* FROM previous_progress;
DROP TABLE previous_progress;
CREATE INDEX day_completions ON progress(account,study_date) WHERE status='completed';
ALTER TABLE progress_undos RENAME TO previous_undos;
CREATE TABLE progress_undos (account TEXT NOT NULL REFERENCES accounts(account), action_id TEXT NOT NULL,
 lesson_id TEXT NOT NULL REFERENCES lessons(id), undone_at INTEGER NOT NULL, PRIMARY KEY(account,action_id));
INSERT INTO progress_undos SELECT 'owner',* FROM previous_undos;
DROP TABLE previous_undos;
CREATE INDEX progress_undos_by_lesson ON progress_undos(account,lesson_id,undone_at);

ALTER TABLE push_destinations RENAME TO previous_push;
CREATE TABLE push_destinations (
 account TEXT NOT NULL REFERENCES accounts(account), device TEXT NOT NULL CHECK(device IN ('phone','desktop')),
 endpoint TEXT NOT NULL UNIQUE, subscription TEXT NOT NULL, registered_at INTEGER NOT NULL, PRIMARY KEY(account,device)
);
INSERT INTO push_destinations SELECT 'owner',* FROM previous_push;
DROP TABLE previous_push;
ALTER TABLE deliveries ADD COLUMN account TEXT NOT NULL DEFAULT 'owner';
ALTER TABLE deliveries ADD COLUMN attempts INTEGER NOT NULL DEFAULT 1;
CREATE INDEX account_deliveries ON deliveries(account,updated_at DESC);

CREATE TABLE login_challenges (state TEXT PRIMARY KEY, expires INTEGER NOT NULL);
