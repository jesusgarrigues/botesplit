CREATE TABLE password_recovery (
  challenge TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  digest TEXT NOT NULL,
  created INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX recovery_user ON password_recovery(user_id,created);
CREATE INDEX recovery_age ON password_recovery(created);
CREATE TRIGGER invalidate_recovery AFTER UPDATE OF email,email_verified,password_hash,disabled ON users
WHEN OLD.email IS NOT NEW.email OR OLD.email_verified IS NOT NEW.email_verified
  OR OLD.password_hash IS NOT NEW.password_hash OR OLD.disabled IS NOT NEW.disabled
BEGIN
  DELETE FROM password_recovery WHERE user_id=NEW.id;
END;
