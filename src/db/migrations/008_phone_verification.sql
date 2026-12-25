ALTER TABLE users ADD COLUMN phone_verified INTEGER NOT NULL DEFAULT 0;
CREATE TABLE phone_challenges (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  digest TEXT NOT NULL UNIQUE,
  created INTEGER NOT NULL
);
CREATE TRIGGER phone_changed AFTER UPDATE OF phone ON users WHEN OLD.phone IS NOT NEW.phone BEGIN
  UPDATE users SET phone_verified=0 WHERE id=NEW.id;
END;
