import {
  apiTaskCompletionSchema,
  apiTaskOccurrenceSchema,
  apiTaskSchema,
  taskCompletionPayloadSchema,
  taskCompletionsPayloadSchema,
  taskCreateBodySchema,
  taskOccurrencesPayloadSchema,
  taskPayloadSchema,
  tasksPayloadSchema,
  taskUpdateBodySchema,
  type ApiTask,
  type TaskCreateBody,
} from "@renewlet/shared/schemas/tasks";
import { isTaskOccurrenceOnDate, nextTaskOccurrenceDate, taskLocalDate } from "@renewlet/shared/tasks";
import { isValidDateOnly } from "@renewlet/shared/runtime";
import { completeTaskSubtasksStatement, syncTaskParentStatements } from "./task-subtasks";
import { requireAuth } from "./auth";
import { boolToInt, getSettings, intToBool, newId, nowIso, TASK_COLUMNS } from "./db";
import { HttpError, ok, readJson, requestLocale, successJson } from "./http";
import { serverText } from "./server-i18n";
import type { Env, TaskCompletionRow, TaskRow } from "./types";

export async function readTasks(request: Request, env: Env): Promise<Response> {
  const auth = await requireAuth(request, env);
  const rows = await env.DB.prepare(`SELECT ${TASK_COLUMNS} FROM tasks WHERE user_id = ? ORDER BY created_at DESC, id DESC`)
    .bind(auth.user.id).all<TaskRow>();
  return successJson(tasksPayloadSchema.parse({ tasks: rows.results.map((row) => toApiTask(row)) }));
}

export async function readTask(request: Request, env: Env, id: string): Promise<Response> {
  const auth = await requireAuth(request, env);
  const row = await getTask(env, auth.user.id, id);
  if (!row) throw taskNotFound(request);
  return successJson(taskPayloadSchema.parse({ task: toApiTask(row) }));
}

export async function createTask(request: Request, env: Env): Promise<Response> {
  const auth = await requireAuth(request, env);
  const body = await readJson(request, taskCreateBodySchema, requestLocale(request));
  const settings = await getSettings(env, auth.user.id);
  const timestamp = nowIso();
  const row = taskRow(newId("task"), auth.user.id, settings.timezone, body, timestamp, timestamp);
  await env.DB.prepare(`
    INSERT INTO tasks (
      id, user_id, title, notes, enabled, show_in_calendar, timezone, reminder_time, recurrence_type, recurrence_config_json,
      repeat_reminder_enabled, repeat_reminder_interval_minutes, start_date, end_date, created_at, updated_at, subtasks_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).bind(...taskRowValues(row)).run();
  return successJson(taskPayloadSchema.parse({ task: toApiTask(row) }), { status: 201 });
}

export async function updateTask(request: Request, env: Env, id: string): Promise<Response> {
  const auth = await requireAuth(request, env);
  const existing = await getTask(env, auth.user.id, id);
  if (!existing) throw taskNotFound(request);
  const patch = await readJson(request, taskUpdateBodySchema, requestLocale(request));
  const body = taskCreateBodySchema.parse({ ...taskBody(existing), ...patch });
  const row = taskRow(existing.id, existing.user_id, existing.timezone, body, existing.created_at, nowIso());
  const update = env.DB.prepare(`
    UPDATE tasks SET
      title = ?, notes = ?, enabled = ?, show_in_calendar = ?, reminder_time = ?, recurrence_type = ?, recurrence_config_json = ?,
      repeat_reminder_enabled = ?, repeat_reminder_interval_minutes = ?, start_date = ?, end_date = ?, updated_at = ?, subtasks_json = ?
    WHERE user_id = ? AND id = ?
  `).bind(
    row.title,
    row.notes,
    row.enabled,
    row.show_in_calendar,
    row.reminder_time,
    row.recurrence_type,
    row.recurrence_config_json,
    row.repeat_reminder_enabled,
    row.repeat_reminder_interval_minutes,
    row.start_date,
    row.end_date,
    row.updated_at,
    row.subtasks_json,
    auth.user.id,
    id,
  );
  const statements = [update];
  if (patch.subtasks !== undefined) {
    statements.push(
      env.DB.prepare(`DELETE FROM task_subtask_completions WHERE user_id = ? AND task_id = ?
        AND subtask_id NOT IN (SELECT json_extract(value, '$.id') FROM json_each(?))`)
        .bind(auth.user.id, id, row.subtasks_json),
      ...syncTaskParentStatements(env, auth.user.id, id, nowIso(), null, taskLocalDate(new Date(), row.timezone)),
    );
  }
  await env.DB.batch(statements);
  return successJson(taskPayloadSchema.parse({ task: toApiTask(row) }));
}

export async function deleteTask(request: Request, env: Env, id: string): Promise<Response> {
  const auth = await requireAuth(request, env);
  const result = await env.DB.prepare("DELETE FROM tasks WHERE user_id = ? AND id = ?").bind(auth.user.id, id).run();
  if ((result.meta.changes ?? 0) === 0) throw taskNotFound(request);
  return ok();
}

export async function readTodayTasks(request: Request, env: Env): Promise<Response> {
  const auth = await requireAuth(request, env);
  const rows = await env.DB.prepare(`SELECT ${TASK_COLUMNS} FROM tasks WHERE user_id = ? AND enabled = 1 ORDER BY reminder_time, created_at, id`)
    .bind(auth.user.id).all<TaskRow>();
  const now = new Date();
  const occurrences = rows.results
    .map((row) => ({ row, task: toApiTask(row, now), date: taskLocalDate(now, row.timezone) }))
    .filter(({ task, date }) => isTaskOccurrenceOnDate(task, date));
  const completions = await completionMapForDates(env, auth.user.id, [...new Set(occurrences.map(({ date }) => date))]);
  return successJson(taskOccurrencesPayloadSchema.parse({
    tasks: occurrences.map(({ task, date }) => {
      const completion = completions.get(completionKey(task.id, date));
      return apiTaskOccurrenceSchema.parse({
        ...task,
        occurrenceDate: date,
        completed: Boolean(completion),
        completedAt: completion?.completed_at ?? null,
      });
    }),
  }));
}

export async function readTaskCompletions(request: Request, env: Env): Promise<Response> {
  const auth = await requireAuth(request, env);
  const result = await env.DB.prepare(`
    SELECT task_completions.id, task_completions.task_id, task_completions.user_id,
      task_completions.occurrence_date, task_completions.completed_at, task_completions.created_at,
      tasks.title AS task_title
    FROM task_completions
    JOIN tasks ON tasks.id = task_completions.task_id
    WHERE task_completions.user_id = ? AND tasks.user_id = ?
    ORDER BY task_completions.occurrence_date DESC, task_completions.completed_at DESC
  `).bind(auth.user.id, auth.user.id).all<TaskCompletionRow & { task_title: string }>();
  return successJson(taskCompletionsPayloadSchema.parse({
    completions: result.results.map((row) => completionResponse(row, row.task_title)),
  }));
}

export async function completeTaskOccurrence(request: Request, env: Env, id: string, occurrenceDate: string): Promise<Response> {
  const auth = await requireAuth(request, env);
  const row = await getTask(env, auth.user.id, id);
  if (!row) throw taskNotFound(request);
  validateCompletableOccurrence(request, row, occurrenceDate);
  const timestamp = nowIso();
  await env.DB.batch([env.DB.prepare(`
    INSERT OR IGNORE INTO task_completions (id, task_id, user_id, occurrence_date, completed_at, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).bind(newId("done"), row.id, auth.user.id, occurrenceDate, timestamp, timestamp),
    completeTaskSubtasksStatement(env, auth.user.id, id, occurrenceDate, timestamp),
  ]);
  const completion = await env.DB.prepare(`
    SELECT id, task_id, user_id, occurrence_date, completed_at, created_at
    FROM task_completions WHERE task_id = ? AND user_id = ? AND occurrence_date = ? LIMIT 1
  `).bind(row.id, auth.user.id, occurrenceDate).first<TaskCompletionRow>();
  if (!completion) throw new Error("TASK_COMPLETION_CREATE_FAILED");
  return successJson(taskCompletionPayloadSchema.parse({ completion: completionResponse(completion, row.title) }));
}

export async function uncompleteTaskOccurrence(request: Request, env: Env, id: string, occurrenceDate: string): Promise<Response> {
  const auth = await requireAuth(request, env);
  const row = await getTask(env, auth.user.id, id);
  if (!row) throw taskNotFound(request);
  validateCompletableOccurrence(request, row, occurrenceDate);
  await env.DB.batch([
    env.DB.prepare("DELETE FROM task_completions WHERE task_id = ? AND user_id = ? AND occurrence_date = ?")
      .bind(row.id, auth.user.id, occurrenceDate),
    env.DB.prepare("DELETE FROM task_subtask_completions WHERE task_id = ? AND user_id = ? AND occurrence_date = ?")
      .bind(row.id, auth.user.id, occurrenceDate),
  ]);
  return ok();
}

export async function getTask(env: Env, userId: string, id: string): Promise<TaskRow | null> {
  return await env.DB.prepare(`SELECT ${TASK_COLUMNS} FROM tasks WHERE user_id = ? AND id = ? LIMIT 1`)
    .bind(userId, id).first<TaskRow>();
}

const taskDefinitionSchema = apiTaskSchema.omit({ nextOccurrenceDate: true });

export function toTaskDefinition(row: TaskRow) {
  return taskDefinitionSchema.parse({
    id: row.id,
    title: row.title,
    ...(row.notes ? { notes: row.notes } : {}),
    enabled: intToBool(row.enabled),
    showInCalendar: intToBool(row.show_in_calendar),
    subtasks: JSON.parse(row.subtasks_json) as unknown,
    timezone: row.timezone,
    reminderTime: row.reminder_time,
    recurrenceType: row.recurrence_type,
    recurrenceConfig: JSON.parse(row.recurrence_config_json) as unknown,
    repeatReminderEnabled: intToBool(row.repeat_reminder_enabled),
    repeatReminderIntervalMinutes: row.repeat_reminder_interval_minutes,
    startDate: row.start_date,
    endDate: row.end_date,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  });
}

export function toApiTask(row: TaskRow, now = new Date()): ApiTask {
  const base = toTaskDefinition(row);
  const today = taskLocalDate(now, base.timezone);
  return apiTaskSchema.parse({ ...base, nextOccurrenceDate: nextTaskOccurrenceDate(base, today) });
}

function taskRow(id: string, userId: string, timezone: string, body: TaskCreateBody, createdAt: string, updatedAt: string): TaskRow {
  return {
    id,
    user_id: userId,
    title: body.title,
    notes: body.notes ?? null,
    enabled: boolToInt(body.enabled),
    show_in_calendar: boolToInt(body.showInCalendar),
    subtasks_json: JSON.stringify(body.subtasks),
    timezone,
    reminder_time: body.reminderTime,
    recurrence_type: body.recurrenceType,
    recurrence_config_json: JSON.stringify(body.recurrenceConfig),
    repeat_reminder_enabled: boolToInt(body.repeatReminderEnabled),
    repeat_reminder_interval_minutes: body.repeatReminderIntervalMinutes,
    start_date: body.startDate,
    end_date: body.endDate,
    created_at: createdAt,
    updated_at: updatedAt,
  };
}

function taskRowValues(row: TaskRow): unknown[] {
  return [
    row.id,
    row.user_id,
    row.title,
    row.notes,
    row.enabled,
    row.show_in_calendar,
    row.timezone,
    row.reminder_time,
    row.recurrence_type,
    row.recurrence_config_json,
    row.repeat_reminder_enabled,
    row.repeat_reminder_interval_minutes,
    row.start_date,
    row.end_date,
    row.created_at,
    row.updated_at,
    row.subtasks_json,
  ];
}

function taskBody(row: TaskRow): TaskCreateBody {
  return taskCreateBodySchema.parse({
    title: row.title,
    notes: row.notes,
    enabled: intToBool(row.enabled),
    showInCalendar: intToBool(row.show_in_calendar),
    subtasks: JSON.parse(row.subtasks_json) as unknown,
    reminderTime: row.reminder_time,
    recurrenceType: row.recurrence_type,
    recurrenceConfig: JSON.parse(row.recurrence_config_json) as unknown,
    repeatReminderEnabled: intToBool(row.repeat_reminder_enabled),
    repeatReminderIntervalMinutes: row.repeat_reminder_interval_minutes,
    startDate: row.start_date,
    endDate: row.end_date,
  });
}

export function validateCompletableOccurrence(request: Request, row: TaskRow, occurrenceDate: string): void {
  const task = toApiTask(row);
  if (!isValidDateOnly(occurrenceDate) || occurrenceDate < taskLocalDate(new Date(), task.timezone) || !isTaskOccurrenceOnDate(task, occurrenceDate)) {
    throw new HttpError(400, serverText(requestLocale(request), "common.invalidRequestParameters"), "INVALID_TASK_OCCURRENCE");
  }
}

async function completionMapForDates(env: Env, userId: string, dates: string[]): Promise<Map<string, TaskCompletionRow>> {
  if (dates.length === 0) return new Map();
  const placeholders = dates.map(() => "?").join(", ");
  const result = await env.DB.prepare(`
    SELECT id, task_id, user_id, occurrence_date, completed_at, created_at
    FROM task_completions WHERE user_id = ? AND occurrence_date IN (${placeholders})
  `).bind(userId, ...dates).all<TaskCompletionRow>();
  return new Map(result.results.map((row) => [completionKey(row.task_id, row.occurrence_date), row]));
}

function completionKey(taskId: string, occurrenceDate: string): string {
  return `${taskId}:${occurrenceDate}`;
}

function completionResponse(row: TaskCompletionRow, title: string) {
  return apiTaskCompletionSchema.parse({
    id: row.id,
    taskId: row.task_id,
    title,
    occurrenceDate: row.occurrence_date,
    completedAt: row.completed_at,
    createdAt: row.created_at,
  });
}

function taskNotFound(request: Request): HttpError {
  return new HttpError(404, serverText(requestLocale(request), "common.notFound"), "TASK_NOT_FOUND");
}
