CREATE TABLE progress_undos (
  action_id TEXT PRIMARY KEY,
  lesson_id TEXT NOT NULL REFERENCES lessons(id),
  undone_at INTEGER NOT NULL
);
CREATE INDEX progress_undos_by_lesson ON progress_undos(lesson_id, undone_at);
