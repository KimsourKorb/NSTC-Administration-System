-- Missed-training warnings: one row per warning sent, so each run of missed training days is reported once.
-- A run is identified by the athlete and the day they last came to training (or joined, if they never came):
-- the same run keeps the same key however long it lasts; coming back and missing again starts a new one.
CREATE TABLE training_alerts (
  athlete_id   integer NOT NULL REFERENCES athletes(id) ON DELETE CASCADE,
  last_seen    date NOT NULL,
  missed       integer NOT NULL,
  notified_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (athlete_id, last_seen)
);
