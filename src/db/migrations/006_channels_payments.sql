ALTER TABLE users ADD COLUMN phone TEXT;
ALTER TABLE users ADD COLUMN email_verified INTEGER NOT NULL DEFAULT 0;
CREATE TABLE alert_channels (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  channel TEXT NOT NULL CHECK(channel IN ('email','sms','telegram')),
  destination TEXT NOT NULL,
  verified INTEGER NOT NULL DEFAULT 0,
  enabled INTEGER NOT NULL DEFAULT 0,
  digest TEXT,
  expires INTEGER,
  attempts INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(user_id,channel)
);
CREATE TRIGGER contact_changed AFTER UPDATE OF email,phone ON users BEGIN
  DELETE FROM alert_channels WHERE user_id=NEW.id AND
    ((channel='email' AND OLD.email IS NOT NEW.email) OR (channel='sms' AND OLD.phone IS NOT NEW.phone));
  UPDATE users SET email_verified=0 WHERE id=NEW.id AND OLD.email IS NOT NEW.email;
END;
ALTER TABLE settlements ADD COLUMN kind TEXT NOT NULL DEFAULT 'payment';
ALTER TABLE settlements ADD COLUMN covered_member INTEGER REFERENCES members(id);
ALTER TABLE settlements ADD COLUMN actual_payer INTEGER REFERENCES members(id);
