-- 扩展任务重复类型时重建带 CHECK 的任务表；先重建两个完成记录子表，再移除旧父表。
ALTER TABLE tasks RENAME TO tasks_before_yearly_recurrence;
DROP INDEX idx_tasks_user_created;
DROP INDEX idx_tasks_enabled_schedule;

CREATE TABLE tasks (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 160),
  notes TEXT,
  enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
  show_in_calendar INTEGER NOT NULL DEFAULT 1 CHECK (show_in_calendar IN (0, 1)),
  timezone TEXT NOT NULL,
  reminder_time TEXT NOT NULL CHECK (reminder_time GLOB '[01][0-9]:[0-5][0-9]' OR reminder_time GLOB '2[0-3]:[0-5][0-9]'),
  recurrence_type TEXT NOT NULL CHECK (recurrence_type IN ('none', 'daily', 'weekdays', 'weekly', 'monthly', 'yearly', 'custom-weekly')),
  recurrence_config_json TEXT NOT NULL DEFAULT '{"weekdays":[]}',
  repeat_reminder_enabled INTEGER NOT NULL CHECK (repeat_reminder_enabled IN (0, 1)),
  repeat_reminder_interval_minutes INTEGER NOT NULL CHECK (repeat_reminder_interval_minutes BETWEEN 1 AND 1440),
  start_date TEXT NOT NULL,
  end_date TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  subtasks_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(subtasks_json) AND json_type(subtasks_json) = 'array')
);

INSERT INTO tasks (
  id, user_id, title, notes, enabled, show_in_calendar, timezone, reminder_time, recurrence_type, recurrence_config_json,
  repeat_reminder_enabled, repeat_reminder_interval_minutes, start_date, end_date, created_at, updated_at, subtasks_json
)
SELECT
  id, user_id, title, notes, enabled, show_in_calendar, timezone, reminder_time, recurrence_type, recurrence_config_json,
  repeat_reminder_enabled, repeat_reminder_interval_minutes, start_date, end_date, created_at, updated_at, subtasks_json
FROM tasks_before_yearly_recurrence;

CREATE INDEX idx_tasks_user_created ON tasks (user_id, created_at DESC, id DESC);
CREATE INDEX idx_tasks_enabled_schedule ON tasks (enabled, reminder_time, id);

CREATE TABLE task_completions_after_yearly_recurrence (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  occurrence_date TEXT NOT NULL,
  completed_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (task_id, occurrence_date)
);

INSERT INTO task_completions_after_yearly_recurrence (
  id, task_id, user_id, occurrence_date, completed_at, created_at
)
SELECT id, task_id, user_id, occurrence_date, completed_at, created_at FROM task_completions;

DROP TABLE task_completions;
ALTER TABLE task_completions_after_yearly_recurrence RENAME TO task_completions;
CREATE INDEX idx_task_completions_user_date ON task_completions (user_id, occurrence_date DESC, completed_at DESC);

CREATE TABLE task_subtask_completions_after_yearly_recurrence (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  subtask_id TEXT NOT NULL,
  occurrence_date TEXT NOT NULL,
  completed_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (task_id, subtask_id, occurrence_date)
);

INSERT INTO task_subtask_completions_after_yearly_recurrence (
  id, task_id, user_id, subtask_id, occurrence_date, completed_at, created_at
)
SELECT id, task_id, user_id, subtask_id, occurrence_date, completed_at, created_at FROM task_subtask_completions;

DROP TABLE task_subtask_completions;
ALTER TABLE task_subtask_completions_after_yearly_recurrence RENAME TO task_subtask_completions;
CREATE INDEX idx_task_subtask_completions_user_date ON task_subtask_completions (user_id, occurrence_date);

DROP TABLE tasks_before_yearly_recurrence;
