ALTER TABLE groups ADD COLUMN savings_goal INTEGER CHECK(savings_goal > 0);
CREATE TABLE schedules (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  author INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK(kind IN ('expense','deposit')),
  source_id INTEGER NOT NULL,
  cadence TEXT NOT NULL CHECK(cadence IN ('weekly','monthly')),
  anchor INTEGER NOT NULL,
  due TEXT NOT NULL,
  zone TEXT NOT NULL,
  payload TEXT NOT NULL CHECK(json_valid(payload)),
  paused INTEGER NOT NULL DEFAULT 0,
  UNIQUE(group_id,kind,source_id)
);
CREATE INDEX schedule_due ON schedules(kind,paused,due);
CREATE TRIGGER pause_archived AFTER UPDATE OF archived ON groups WHEN NEW.archived=1 BEGIN
  UPDATE schedules SET paused=1 WHERE group_id=NEW.id;
END;
