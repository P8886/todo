CREATE TABLE tasks (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 160),
  notes TEXT,
  enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
  timezone TEXT NOT NULL,
  reminder_time TEXT NOT NULL CHECK (reminder_time GLOB '[01][0-9]:[0-5][0-9]' OR reminder_time GLOB '2[0-3]:[0-5][0-9]'),
  recurrence_type TEXT NOT NULL CHECK (recurrence_type IN ('none', 'daily', 'weekdays', 'weekly', 'monthly', 'custom-weekly')),
  recurrence_config_json TEXT NOT NULL DEFAULT '{"weekdays":[]}',
  repeat_reminder_enabled INTEGER NOT NULL CHECK (repeat_reminder_enabled IN (0, 1)),
  repeat_reminder_interval_minutes INTEGER NOT NULL CHECK (repeat_reminder_interval_minutes BETWEEN 5 AND 1440),
  start_date TEXT NOT NULL,
  end_date TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_tasks_user_created ON tasks (user_id, created_at DESC, id DESC);
CREATE INDEX idx_tasks_enabled_schedule ON tasks (enabled, reminder_time, id);

CREATE TABLE task_completions (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  occurrence_date TEXT NOT NULL,
  completed_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (task_id, occurrence_date)
);

CREATE INDEX idx_task_completions_user_date ON task_completions (user_id, occurrence_date DESC, completed_at DESC);

-- 通知 job 从“每用户每分钟”扩展成业务来源身份；订阅继续使用聚合身份，Task 使用 task + occurrence + instant。
CREATE TABLE _renewlet_notification_job_messages_task_source AS
SELECT job_id, chunk_index, content FROM notification_job_messages;

DROP TRIGGER IF EXISTS renewlet_notification_message_contract_insert;
DROP TRIGGER IF EXISTS renewlet_notification_message_contract_update;
DROP TABLE notification_job_messages;
ALTER TABLE notification_jobs RENAME TO notification_jobs_before_task_sources;

CREATE TABLE notification_jobs (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  source_type TEXT NOT NULL CHECK (source_type IN ('subscription', 'task')),
  source_id TEXT NOT NULL DEFAULT '',
  occurrence_date TEXT NOT NULL,
  scheduled_local_date TEXT NOT NULL,
  scheduled_local_time TEXT NOT NULL,
  time_zone TEXT NOT NULL,
  scheduled_instant_utc TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'sending', 'sent', 'failed', 'skipped')),
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  result_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (user_id, source_type, source_id, occurrence_date, scheduled_instant_utc, time_zone)
);

INSERT INTO notification_jobs (
  id, user_id, source_type, source_id, occurrence_date,
  scheduled_local_date, scheduled_local_time, time_zone, scheduled_instant_utc,
  status, attempts, last_error, result_json, created_at, updated_at
)
SELECT
  id, user_id, 'subscription', '', scheduled_local_date,
  scheduled_local_date, scheduled_local_time, time_zone, scheduled_instant_utc,
  status, attempts, last_error, result_json, created_at, updated_at
FROM notification_jobs_before_task_sources;

DROP TABLE notification_jobs_before_task_sources;

CREATE INDEX idx_notification_jobs_user_created ON notification_jobs (user_id, created_at DESC);
CREATE INDEX idx_notification_jobs_status ON notification_jobs (status, scheduled_instant_utc);
CREATE INDEX idx_notification_jobs_source ON notification_jobs (user_id, source_type, source_id, occurrence_date);

CREATE TABLE notification_job_messages (
  job_id TEXT NOT NULL REFERENCES notification_jobs(id) ON DELETE CASCADE,
  chunk_index INTEGER NOT NULL CHECK (chunk_index >= 0),
  content TEXT NOT NULL CHECK (length(content) BETWEEN 1 AND 8192),
  PRIMARY KEY (job_id, chunk_index)
);

INSERT INTO notification_job_messages (job_id, chunk_index, content)
SELECT job_id, chunk_index, content FROM _renewlet_notification_job_messages_task_source;
DROP TABLE _renewlet_notification_job_messages_task_source;

CREATE TRIGGER renewlet_notification_message_contract_insert
BEFORE INSERT ON notification_jobs
FOR EACH ROW
WHEN json_type(NEW.result_json, '$.message') IS NOT NULL OR length(CAST(NEW.result_json AS BLOB)) > 65536
BEGIN
  SELECT RAISE(ABORT, 'NOTIFICATION_MESSAGE_STORAGE_CONTRACT_INVALID');
END;

CREATE TRIGGER renewlet_notification_message_contract_update
BEFORE UPDATE OF result_json ON notification_jobs
FOR EACH ROW
WHEN json_type(NEW.result_json, '$.message') IS NOT NULL OR length(CAST(NEW.result_json AS BLOB)) > 65536
BEGIN
  SELECT RAISE(ABORT, 'NOTIFICATION_MESSAGE_STORAGE_CONTRACT_INVALID');
END;
