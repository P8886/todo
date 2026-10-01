import { taskSubtaskCompletionsPayloadSchema } from "@renewlet/shared/schemas/tasks";
import { requireAuth } from "./auth";
import { newId, nowIso } from "./db";
import { HttpError, ok, requestLocale, successJson } from "./http";
import { serverText } from "./server-i18n";
import { getTask, toTaskDefinition, validateCompletableOccurrence } from "./tasks";
import type { Env, TaskSubtaskCompletionRow } from "./types";

export async function readTaskSubtaskCompletions(request: Request, env: Env): Promise<Response> {
  const auth = await requireAuth(request, env);
  const result = await env.DB.prepare("SELECT * FROM task_subtask_completions WHERE user_id = ?")
    .bind(auth.user.id).all<TaskSubtaskCompletionRow>();
  return successJson(taskSubtaskCompletionsPayloadSchema.parse({ completions: result.results.map(subtaskCompletionResponse) }));
}

export function subtaskCompletionResponse(row: TaskSubtaskCompletionRow) {
  return {
    id: row.id, taskId: row.task_id, subtaskId: row.subtask_id, occurrenceDate: row.occurrence_date,
    completedAt: row.completed_at, createdAt: row.created_at,
  };
}

export function completeTaskSubtasksStatement(env: Env, userId: string, taskId: string, date: string, timestamp: string): D1PreparedStatement {
  return env.DB.prepare(`INSERT OR IGNORE INTO task_subtask_completions
    (id, task_id, user_id, subtask_id, occurrence_date, completed_at, created_at)
    SELECT lower(hex(randomblob(16))), tasks.id, tasks.user_id, json_extract(child.value, '$.id'), ?, ?, ?
    FROM tasks, json_each(tasks.subtasks_json) child WHERE tasks.id = ? AND tasks.user_id = ?`)
    .bind(date, timestamp, timestamp, taskId, userId);
}

// Called in the same D1 batch as the child mutation: concurrent check-ins must not leave a stale parent state.
export function syncTaskParentStatements(env: Env, userId: string, taskId: string, timestamp: string, date: string | null = null, fromDate = ""): D1PreparedStatement[] {
  return [
    env.DB.prepare(`INSERT OR IGNORE INTO task_completions (id, task_id, user_id, occurrence_date, completed_at, created_at)
      SELECT lower(hex(randomblob(16))), t.id, t.user_id, progress.occurrence_date, ?, ?
      FROM tasks t JOIN (SELECT DISTINCT task_id, occurrence_date FROM task_subtask_completions
        WHERE user_id = ? AND task_id = ? AND (? IS NULL OR occurrence_date = ?) AND occurrence_date >= ?) progress ON progress.task_id = t.id
      WHERE t.user_id = ? AND json_array_length(t.subtasks_json) > 0
        AND NOT EXISTS (SELECT 1 FROM json_each(t.subtasks_json) child WHERE NOT EXISTS (
          SELECT 1 FROM task_subtask_completions done WHERE done.task_id = t.id AND done.user_id = t.user_id
            AND done.occurrence_date = progress.occurrence_date AND done.subtask_id = json_extract(child.value, '$.id')))`)
      .bind(timestamp, timestamp, userId, taskId, date, date, fromDate, userId),
    env.DB.prepare(`DELETE FROM task_completions WHERE user_id = ? AND task_id = ?
      AND (? IS NULL OR occurrence_date = ?) AND occurrence_date >= ? AND EXISTS (
        SELECT 1 FROM tasks t, json_each(t.subtasks_json) child WHERE t.id = task_completions.task_id
          AND NOT EXISTS (SELECT 1 FROM task_subtask_completions done WHERE done.task_id = t.id
            AND done.user_id = t.user_id AND done.occurrence_date = task_completions.occurrence_date
            AND done.subtask_id = json_extract(child.value, '$.id')))`)
      .bind(userId, taskId, date, date, fromDate),
  ];
}

export async function setTaskSubtaskCompleted(request: Request, env: Env, taskId: string, subtaskId: string, date: string, completed: boolean): Promise<Response> {
  const auth = await requireAuth(request, env);
  const row = await getTask(env, auth.user.id, taskId);
  if (!row || !toTaskDefinition(row).subtasks.some((item) => item.id === subtaskId)) {
    throw new HttpError(404, serverText(requestLocale(request), "common.notFound"), "TASK_SUBTASK_NOT_FOUND");
  }
  await validateCompletableOccurrence(request, row, date, env);
  const timestamp = nowIso();
  const write = completed
    ? env.DB.prepare(`INSERT OR IGNORE INTO task_subtask_completions
        (id, task_id, user_id, subtask_id, occurrence_date, completed_at, created_at)
        SELECT ?, id, user_id, ?, ?, ?, ? FROM tasks WHERE id = ? AND user_id = ?
          AND EXISTS (SELECT 1 FROM json_each(subtasks_json) WHERE json_extract(value, '$.id') = ?)`)
      .bind(newId("subdone"), subtaskId, date, timestamp, timestamp, taskId, auth.user.id, subtaskId)
    : env.DB.prepare("DELETE FROM task_subtask_completions WHERE task_id = ? AND user_id = ? AND subtask_id = ? AND occurrence_date = ?")
      .bind(taskId, auth.user.id, subtaskId, date);
  await env.DB.batch([write, ...syncTaskParentStatements(env, auth.user.id, taskId, timestamp, date)]);
  return ok();
}
