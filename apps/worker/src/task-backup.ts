import { taskBackupSchema, type TaskBackup } from "@renewlet/shared/schemas/tasks";
import type { ImportConflictMode } from "@renewlet/shared/schemas/import-export";
import { TASK_COLUMNS, newId } from "./db";
import { subtaskCompletionResponse } from "./task-subtasks";
import { toApiTask } from "./tasks";
import type { Env, TaskCompletionRow, TaskRow, TaskSubtaskCompletionRow } from "./types";

export async function readTaskBackup(env: Env, userId: string): Promise<TaskBackup> {
  const [tasks, completions, subtaskCompletions] = await env.DB.batch([
    env.DB.prepare(`SELECT ${TASK_COLUMNS} FROM tasks WHERE user_id = ? ORDER BY id`).bind(userId),
    env.DB.prepare(`SELECT c.*, t.title AS task_title FROM task_completions c
      JOIN tasks t ON t.id = c.task_id WHERE c.user_id = ? AND t.user_id = ?
      ORDER BY c.occurrence_date DESC, c.id`).bind(userId, userId),
    env.DB.prepare("SELECT * FROM task_subtask_completions WHERE user_id = ? ORDER BY id").bind(userId),
  ]);
  return taskBackupSchema.parse({
    subtaskCompletions: (subtaskCompletions!.results as TaskSubtaskCompletionRow[]).map(subtaskCompletionResponse),
    tasks: (tasks!.results as TaskRow[]).map((row) => toApiTask(row)),
    completions: (completions!.results as (TaskCompletionRow & { task_title: string })[]).map((row) => ({
      id: row.id, taskId: row.task_id, title: row.task_title, occurrenceDate: row.occurrence_date,
      completedAt: row.completed_at, createdAt: row.created_at,
    })),
  });
}

// Account-scoped, deterministic IDs make retry/import idempotent in both runtimes.
// An existing owned source ID takes precedence for restoring one's own backup.
export async function importedTaskId(userId: string, sourceId: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`task-import:${userId}:${sourceId}`));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("").slice(0, 15);
}

export async function taskImportStatements(
  env: Env, userId: string, backup: TaskBackup, mode: ImportConflictMode,
): Promise<D1PreparedStatement[]> {
  const existing = await env.DB.prepare("SELECT id FROM tasks WHERE user_id = ?").bind(userId).all<{ id: string }>();
  const owned = new Set(existing.results.map((row) => row.id));
  const mapping = new Map<string, string>();
  const rows = [];
  for (const task of backup.tasks) {
    const id = owned.has(task.id) ? task.id : await importedTaskId(userId, task.id);
    if (mode === "skip" && owned.has(id)) continue;
    mapping.set(task.id, id);
    rows.push({ ...task, id });
  }
  if (rows.length === 0) return [];
  const completions = backup.completions.flatMap((completion) => {
    const taskId = mapping.get(completion.taskId);
    return taskId ? [{ ...completion, id: newId("done"), taskId }] : [];
  });
  const subtaskCompletions = backup.subtaskCompletions.flatMap((completion) => {
    const taskId = mapping.get(completion.taskId);
    return taskId ? [{ ...completion, id: newId("subdone"), taskId }] : [];
  });
  const json = JSON.stringify(rows);
  return [
    env.DB.prepare(`DELETE FROM task_subtask_completions WHERE user_id = ?
      AND task_id IN (SELECT json_extract(value, '$.id') FROM json_each(?))`).bind(userId, json),
    env.DB.prepare(`DELETE FROM task_completions WHERE user_id = ?
      AND task_id IN (SELECT json_extract(value, '$.id') FROM json_each(?))`).bind(userId, json),
    env.DB.prepare(`INSERT INTO tasks (${TASK_COLUMNS})
      SELECT json_extract(value, '$.subtasks'), json_extract(value, '$.showInCalendar'), json_extract(value, '$.id'), ?, json_extract(value, '$.title'), json_extract(value, '$.notes'),
        json_extract(value, '$.enabled'), json_extract(value, '$.timezone'), json_extract(value, '$.reminderTime'),
        json_extract(value, '$.recurrenceType'), json_extract(value, '$.recurrenceConfig'),
        json_extract(value, '$.repeatReminderEnabled'), json_extract(value, '$.repeatReminderIntervalMinutes'),
        json_extract(value, '$.startDate'), json_extract(value, '$.endDate'),
        json_extract(value, '$.createdAt'), json_extract(value, '$.updatedAt')
      FROM json_each(?) WHERE true
      ON CONFLICT(id) DO UPDATE SET subtasks_json = excluded.subtasks_json, show_in_calendar = excluded.show_in_calendar, title = excluded.title, notes = excluded.notes, enabled = excluded.enabled,
        timezone = excluded.timezone, reminder_time = excluded.reminder_time, recurrence_type = excluded.recurrence_type,
        recurrence_config_json = excluded.recurrence_config_json, repeat_reminder_enabled = excluded.repeat_reminder_enabled,
        repeat_reminder_interval_minutes = excluded.repeat_reminder_interval_minutes, start_date = excluded.start_date,
        end_date = excluded.end_date, created_at = excluded.created_at, updated_at = excluded.updated_at
      WHERE tasks.user_id = excluded.user_id`).bind(userId, json),
    env.DB.prepare(`INSERT INTO task_completions (id, task_id, user_id, occurrence_date, completed_at, created_at)
      SELECT json_extract(value, '$.id'), json_extract(value, '$.taskId'), ?,
        json_extract(value, '$.occurrenceDate'), json_extract(value, '$.completedAt'), json_extract(value, '$.createdAt')
      FROM json_each(?)`).bind(userId, JSON.stringify(completions)),
    env.DB.prepare(`INSERT INTO task_subtask_completions (id, task_id, user_id, subtask_id, occurrence_date, completed_at, created_at)
      SELECT json_extract(value, '$.id'), json_extract(value, '$.taskId'), ?, json_extract(value, '$.subtaskId'),
        json_extract(value, '$.occurrenceDate'), json_extract(value, '$.completedAt'), json_extract(value, '$.createdAt')
      FROM json_each(?)`).bind(userId, JSON.stringify(subtaskCompletions)),
  ];
}
