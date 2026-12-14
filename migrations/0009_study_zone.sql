-- Prior credit and cutoff history used Cairo time. Keep that until setup is saved.
ALTER TABLE settings ADD COLUMN time_zone TEXT NOT NULL DEFAULT 'Africa/Cairo';
ALTER TABLE settings ADD COLUMN setup_complete INTEGER NOT NULL DEFAULT 0;
ALTER TABLE cutoff_history ADD COLUMN time_zone TEXT NOT NULL DEFAULT 'Africa/Cairo';

-- Never opt existing devices into alerts on previously silent study days.
-- Leave their chosen study days intact and let the learner re-enable reminders.
UPDATE settings SET first_enabled = 0, follow_enabled = 0
WHERE (study_days & reminder_days) <> study_days OR first_enabled = 0;
ALTER TABLE settings DROP COLUMN reminder_days;
ALTER TABLE settings DROP COLUMN optional_follow;
