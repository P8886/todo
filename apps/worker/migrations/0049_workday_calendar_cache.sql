CREATE TABLE workday_calendar_cache (
  year INTEGER PRIMARY KEY,
  calendar_json TEXT,
  retry_after INTEGER NOT NULL DEFAULT 0
);
