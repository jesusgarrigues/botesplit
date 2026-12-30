-- Attempt counters for throttle(): one row per attempt, kept until it leaves its window.
-- In the database rather than in memory, so a restart does not hand an attacker a fresh budget.
CREATE TABLE rate_limits (
  key TEXT NOT NULL,
  expires INTEGER NOT NULL
);
CREATE INDEX rate_limits_key ON rate_limits(key, expires);
CREATE INDEX rate_limits_expires ON rate_limits(expires);
