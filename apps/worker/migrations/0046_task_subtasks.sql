ALTER TABLE tasks ADD COLUMN subtasks_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(subtasks_json) AND json_type(subtasks_json) = 'array');

CREATE TABLE task_subtask_completions (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  subtask_id TEXT NOT NULL,
  occurrence_date TEXT NOT NULL,
  completed_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (task_id, subtask_id, occurrence_date)
);
CREATE INDEX idx_task_subtask_completions_user_date ON task_subtask_completions (user_id, occurrence_date);
