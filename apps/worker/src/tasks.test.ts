import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createDefaultAppSettings } from "@renewlet/shared/settings-defaults";
import type { Env, TaskRow } from "./types";
import { applyImport } from "./import-export";
import { taskBackupSchema } from "@renewlet/shared/schemas/tasks";
import { readTaskBackup, taskImportStatements, importedTaskId } from "./task-backup";
import { setTaskSubtaskCompleted } from "./task-subtasks";
import { getTask, toApiTask, readTodayTasks, readTaskCompletions, completeTaskOccurrence, uncompleteTaskOccurrence, updateTask } from "./tasks";
import { runScheduledTaskNotifications } from "./task-notifications";
import * as taskSchedule from "@renewlet/shared/tasks";

const channelMocks = vi.hoisted(() => ({ sendChannels: vi.fn() }));
vi.mock("./notification-channel-send", () => ({ sendChannels: channelMocks.sendChannels }));

vi.mock("./auth", () => ({ requireAuth: async () => ({ user: { id: "user-a" } }) }));

const databases: DatabaseSync[] = [];
it("hides workday tasks and suppresses all reminders on National Day, but sends on makeup Saturday", async () => {
  const database = migratedDatabase();
  insertUser(database, "user-a");
  insertTask(database, "task-a", "user-a");
  database.prepare("UPDATE tasks SET recurrence_type = 'weekdays'").run();
  const settings = createDefaultAppSettings();
  settings.enabledChannels = ["email"];
  database.prepare("INSERT INTO settings (user_id, settings_json, created_at, updated_at) VALUES (?, ?, ?, ?)")
    .run("user-a", JSON.stringify(settings), "2026-09-16T00:00:00Z", "2026-09-16T00:00:00Z");
  const env = envForDatabase(database);
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-10-01T10:00:30Z"));
  const response = await readTodayTasks(new Request("https://example.test/api/app/tasks/today"), env);
  expect(await response.json()).toMatchObject({ data: { tasks: [] } });
  await runScheduledTaskNotifications(env, new Date("2026-10-01T10:00:30Z"));
  await runScheduledTaskNotifications(env, new Date("2026-10-01T10:30:30Z"));
  expect(channelMocks.sendChannels).not.toHaveBeenCalled();
  channelMocks.sendChannels.mockResolvedValue({ attempted: ["email"], succeeded: ["email"], failed: [] });
  await runScheduledTaskNotifications(env, new Date("2026-10-10T10:00:30Z"));
  expect(channelMocks.sendChannels).toHaveBeenCalledTimes(1);
});
afterEach(() => {
  vi.useRealTimers();
  channelMocks.sendChannels.mockReset();
  for (const database of databases.splice(0)) database.close();
});

function migratedDatabase(throughMigration?: string): DatabaseSync {
  const database = new DatabaseSync(":memory:");
  databases.push(database);
  database.exec("PRAGMA foreign_keys = ON");
  const migrationsDirectory = resolve(import.meta.dirname, "../migrations");
  for (const name of readdirSync(migrationsDirectory).filter((value) => value.endsWith(".sql")).sort()) {
    if (throughMigration !== undefined && name > throughMigration) break;
    database.exec(readFileSync(resolve(migrationsDirectory, name), "utf8"));
  }
  return database;
}

function envForDatabase(database: DatabaseSync): Env {
  function prepare(sql: string, params: SQLInputValue[] = []): D1PreparedStatement {
    return {
      bind: (...values: SQLInputValue[]) => prepare(sql, values),
      all: async () => ({ success: true, results: database.prepare(sql).all(...params), meta: {} }),
      first: async () => database.prepare(sql).get(...params) ?? null,
      run: async () => {
        if (/^\s*SELECT/i.test(sql)) return { success: true, results: database.prepare(sql).all(...params), meta: {} };
        const result = database.prepare(sql).run(...params);
        return { success: true, results: [], meta: { changes: Number(result.changes) } };
      },
    } as unknown as D1PreparedStatement;
  }
  return {
    DB: {
      prepare,
      batch: async (statements: D1PreparedStatement[]) => {
        database.exec("BEGIN");
        try {
          const results: D1Result[] = [];
          for (const statement of statements) results.push(await statement.run());
          database.exec("COMMIT");
          return results;
        } catch (error) {
          database.exec("ROLLBACK");
          throw error;
        }
      },
    } as unknown as D1Database,
    ASSETS: {} as Fetcher,
    ASSETS_BUCKET: {} as R2Bucket,
  };
}

function insertUser(database: DatabaseSync, id: string): void {
  database.prepare(`INSERT INTO users (id, email, name, role, banned, ban_reason, password_hash, created_at, updated_at)
    VALUES (?, ?, ?, 'user', 0, '', 'hash', '2026-09-16T00:00:00Z', '2026-09-16T00:00:00Z')`)
    .run(id, `${id}@example.com`, id);
}

function insertTask(database: DatabaseSync, id: string, userId: string): void {
  database.prepare(`INSERT INTO tasks (
    id, user_id, title, notes, enabled, timezone, reminder_time, recurrence_type, recurrence_config_json,
    repeat_reminder_enabled, repeat_reminder_interval_minutes, start_date, end_date, created_at, updated_at
  ) VALUES (?, ?, 'Submit report', NULL, 1, 'Asia/Shanghai', '18:00', 'daily', '{"weekdays":[]}', 1, 30,
    '2026-09-16', NULL, '2026-09-16T00:00:00Z', '2026-09-16T00:00:00Z')`).run(id, userId);
}

describe("Cloudflare task storage", () => {
  it("uses the saved lunar rule for cron and stops repeats after occurrence completion", async () => {
    const database = migratedDatabase();
    insertUser(database, "user-a");
    insertTask(database, "task-a", "user-a");
    const config = { weekdays: [], calendar: "lunar", monthDays: [30], missingDatePolicy: "nearest" };
    database.prepare("UPDATE tasks SET start_date = '2026-01-01', recurrence_type = 'monthly', recurrence_config_json = ?")
      .run(JSON.stringify(config));
    const settings = createDefaultAppSettings();
    settings.enabledChannels = ["email"];
    database.prepare("INSERT INTO settings (user_id, settings_json, notification_locale, created_at, updated_at) VALUES (?, ?, ?, ?, ?)")
      .run("user-a", JSON.stringify(settings), "zh-CN", "2026-01-01T00:00:00Z", "2026-01-01T00:00:00Z");
    channelMocks.sendChannels.mockResolvedValue({ attempted: ["email"], succeeded: ["email"], failed: [] });
    const env = envForDatabase(database);
    await runScheduledTaskNotifications(env, new Date("2026-04-16T10:00:30Z"));
    expect(channelMocks.sendChannels).toHaveBeenCalledTimes(1);
    expect(toApiTask((await getTask(env, "user-a", "task-a"))!).recurrenceConfig).toEqual(config);
    database.prepare("INSERT INTO task_completions (id, task_id, user_id, occurrence_date, completed_at, created_at) VALUES (?, ?, ?, ?, ?, ?)")
      .run("done-lunar", "task-a", "user-a", "2026-04-16", "2026-04-16T10:10:00Z", "2026-04-16T10:10:00Z");
    await runScheduledTaskNotifications(env, new Date("2026-04-16T10:30:30Z"));
    expect(channelMocks.sendChannels).toHaveBeenCalledTimes(1);
    database.prepare("DELETE FROM task_completions").run();
    database.prepare("DELETE FROM notification_jobs").run();
    database.prepare("UPDATE tasks SET recurrence_config_json = ?").run(JSON.stringify({ ...config, missingDatePolicy: "skip" }));
    await runScheduledTaskNotifications(env, new Date("2026-04-16T10:00:30Z"));
    expect(channelMocks.sendChannels).toHaveBeenCalledTimes(1);
  });
  it("preserves completions and accepts a one-minute repeat interval after migration", () => {
    const database = migratedDatabase("0042_tasks.sql");
    insertUser(database, "user-a");
    insertTask(database, "task-a", "user-a");
    database.prepare(`INSERT INTO task_completions (id, task_id, user_id, occurrence_date, completed_at, created_at)
      VALUES ('done-a', 'task-a', 'user-a', '2026-09-16', '2026-09-16T10:12:00Z', '2026-09-16T10:12:00Z')`).run();
    const migrationsDirectory = resolve(import.meta.dirname, "../migrations");
    database.exec(readFileSync(resolve(migrationsDirectory, "0043_task_repeat_interval_min_one.sql"), "utf8"));
    database.prepare("UPDATE tasks SET repeat_reminder_interval_minutes = 1 WHERE id = 'task-a'").run();

    expect(database.prepare("SELECT repeat_reminder_interval_minutes AS interval FROM tasks WHERE id = 'task-a'").get()?.["interval"]).toBe(1);
    expect(database.prepare("SELECT COUNT(*) AS count FROM task_completions WHERE task_id = 'task-a'").get()?.["count"]).toBe(1);
    expect(database.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
  });

  it("preserves tasks and both completion tables while enabling yearly repetition", () => {
    const database = migratedDatabase("0047_subscription_calendar_visibility.sql");
    insertUser(database, "user-a");
    insertTask(database, "task-a", "user-a");
    database.prepare(`UPDATE tasks SET show_in_calendar = 0,
      subtasks_json = '[{"id":"child-a","title":"Card A"}]' WHERE id = 'task-a'`).run();
    database.prepare(`INSERT INTO task_completions (id, task_id, user_id, occurrence_date, completed_at, created_at)
      VALUES ('done-a', 'task-a', 'user-a', '2026-09-16', '2026-09-16T10:12:00Z', '2026-09-16T10:12:00Z')`).run();
    database.prepare(`INSERT INTO task_subtask_completions (id, task_id, user_id, subtask_id, occurrence_date, completed_at, created_at)
      VALUES ('child-done-a', 'task-a', 'user-a', 'child-a', '2026-09-16', '2026-09-16T10:12:00Z', '2026-09-16T10:12:00Z')`).run();

    database.exec(readFileSync(resolve(import.meta.dirname, "../migrations/0048_exclusive_task_yearly_recurrence.sql"), "utf8"));
    expect(database.prepare("SELECT show_in_calendar, subtasks_json FROM tasks WHERE id = 'task-a'").get()).toEqual({
      show_in_calendar: 0, subtasks_json: '[{"id":"child-a","title":"Card A"}]',
    });
    expect(database.prepare("SELECT COUNT(*) AS count FROM task_completions").get()?.["count"]).toBe(1);
    expect(database.prepare("SELECT COUNT(*) AS count FROM task_subtask_completions").get()?.["count"]).toBe(1);
    expect(database.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
    database.prepare(`UPDATE tasks SET recurrence_type = 'yearly',
      recurrence_config_json = '{"weekdays":[],"yearDates":["02-29"]}' WHERE id = 'task-a'`).run();
    database.prepare("DELETE FROM tasks WHERE id = 'task-a'").run();
    expect(database.prepare("SELECT COUNT(*) AS count FROM task_completions").get()?.["count"]).toBe(0);
    expect(database.prepare("SELECT COUNT(*) AS count FROM task_subtask_completions").get()?.["count"]).toBe(0);
  });

  it("stores selected month and year dates through the task API and backup", async () => {
    const database = migratedDatabase();
    insertUser(database, "user-a");
    insertTask(database, "task-a", "user-a");
    const env = envForDatabase(database);
    await updateTask(new Request("https://example.test", { method: "PATCH", body: JSON.stringify({
      recurrenceType: "monthly", recurrenceConfig: { weekdays: [], monthDays: [1, 5, 15] }, startDate: "2026-09-01",
    }) }), env, "task-a");
    expect(toApiTask((await getTask(env, "user-a", "task-a"))!).recurrenceConfig.monthDays).toEqual([1, 5, 15]);
    await updateTask(new Request("https://example.test", { method: "PATCH", body: JSON.stringify({
      recurrenceType: "yearly", recurrenceConfig: { weekdays: [], yearDates: ["02-29", "12-31"] },
    }) }), env, "task-a");
    expect((await readTaskBackup(env, "user-a")).tasks[0]?.recurrenceConfig.yearDates).toEqual(["02-29", "12-31"]);
    await completeTaskOccurrence(new Request("https://example.test"), env, "task-a", "2027-02-28");
    expect((await readTaskBackup(env, "user-a")).completions[0]?.occurrenceDate).toBe("2027-02-28");
  });

  it("keeps task definitions separate and enforces one completion per occurrence", () => {
    const database = migratedDatabase();
    insertUser(database, "user-a");
    insertTask(database, "task-a", "user-a");
    database.prepare(`INSERT INTO task_completions (id, task_id, user_id, occurrence_date, completed_at, created_at)
      VALUES ('done-1', 'task-a', 'user-a', '2026-09-16', '2026-09-16T10:12:00Z', '2026-09-16T10:12:00Z')`).run();
    expect(() => database.prepare(`INSERT INTO task_completions (id, task_id, user_id, occurrence_date, completed_at, created_at)
      VALUES ('done-2', 'task-a', 'user-a', '2026-09-16', '2026-09-16T10:13:00Z', '2026-09-16T10:13:00Z')`).run()).toThrow();
    expect(database.prepare("SELECT COUNT(*) AS count FROM task_completions").get()?.["count"]).toBe(1);
    database.prepare("DELETE FROM tasks WHERE id = 'task-a'").run();
    expect(database.prepare("SELECT COUNT(*) AS count FROM task_completions").get()?.["count"]).toBe(0);
  });

  it("allows independent task jobs at the same minute and rejects the same task occurrence slot twice", () => {
    const database = migratedDatabase();
    insertUser(database, "user-a");
    const insert = database.prepare(`INSERT INTO notification_jobs (
      id, user_id, source_type, source_id, occurrence_date, scheduled_local_date, scheduled_local_time,
      time_zone, scheduled_instant_utc, status, attempts, result_json, created_at, updated_at
    ) VALUES (?, 'user-a', 'task', ?, '2026-09-16', '2026-09-16', '18:00', 'Asia/Shanghai',
      '2026-09-16T10:00:00Z', 'sent', 1, '{}', '2026-09-16T10:00:00Z', '2026-09-16T10:00:00Z')`);
    insert.run("job-1", "task-a");
    insert.run("job-2", "task-b");
    expect(() => insert.run("job-3", "task-a")).toThrow();
  });

  it("maps the stored timezone and daily next occurrence without a global completed flag", () => {
    const row: TaskRow = {
      id: "task-a",
      user_id: "user-a",
      title: "Submit report",
      notes: null,
      enabled: 1,
      show_in_calendar: 1,
      subtasks_json: "[]",
      timezone: "Asia/Shanghai",
      reminder_time: "18:00",
      recurrence_type: "daily",
      recurrence_config_json: '{"weekdays":[]}',
      repeat_reminder_enabled: 1,
      repeat_reminder_interval_minutes: 30,
      start_date: "2026-09-16",
      end_date: null,
      created_at: "2026-09-16T00:00:00Z",
      updated_at: "2026-09-16T00:00:00Z",
    };
    expect(toApiTask(row, new Date("2026-09-16T16:30:00Z"))).toMatchObject({
      timezone: "Asia/Shanghai",
      nextOccurrenceDate: "2026-09-17",
    });
    expect(row).not.toHaveProperty("completed");
  });

  it("isolates task reads by user", async () => {
    const database = migratedDatabase();
    insertUser(database, "user-a");
    insertUser(database, "user-b");
    insertTask(database, "task-b", "user-b");
    const env = envForDatabase(database);
    expect(await getTask(env, "user-a", "task-b")).toBeNull();
    expect((await getTask(env, "user-b", "task-b"))?.id).toBe("task-b");
  });

  it.each(["zh-CN", "en-US"] as const)("sends scheduled task channels only in the saved %s language", async (locale) => {
    const database = migratedDatabase();
    insertUser(database, "user-a");
    insertTask(database, "task-a", "user-a");
    const settings = createDefaultAppSettings();
    settings.enabledChannels = ["email", "telegram"];
    database.prepare("INSERT INTO settings (user_id, settings_json, notification_locale, created_at, updated_at) VALUES (?, ?, ?, ?, ?)")
      .run("user-a", JSON.stringify(settings), locale, "2026-09-16T00:00:00Z", "2026-09-16T00:00:00Z");
    channelMocks.sendChannels.mockResolvedValue({ attempted: ["email", "telegram"], succeeded: ["email", "telegram"], failed: [] });

    await runScheduledTaskNotifications(envForDatabase(database), new Date("2026-09-16T10:00:30Z"));

    expect(channelMocks.sendChannels).toHaveBeenCalledTimes(1);
    const call = channelMocks.sendChannels.mock.calls[0]!;
    expect(call[1]).toEqual(["email", "telegram"]);
    expect(call[4]).toBe(locale);
    expect(call[3].title).toBe(locale === "zh-CN" ? "待办提醒-Submit report" : "Task reminder-Submit report");
    expect(call[3].content).toContain(locale === "zh-CN" ? "状态：尚未完成" : "Status: incomplete");
    expect(call[3].content).not.toContain(locale === "zh-CN" ? "Status: incomplete" : "状态：尚未完成");

    await runScheduledTaskNotifications(envForDatabase(database), new Date("2026-09-16T10:30:30Z"));
    expect(channelMocks.sendChannels).toHaveBeenCalledTimes(2);
    expect(channelMocks.sendChannels.mock.calls[1]![3].title).toBe(locale === "zh-CN" ? "待办重复提醒-Submit report" : "Repeated task reminder-Submit report");
  });

  it("skips a completed queued reminder before sending and keeps cron idempotent", async () => {
    const database = migratedDatabase();
    insertUser(database, "user-a");
    insertTask(database, "task-a", "user-a");
    const settings = createDefaultAppSettings();
    settings.timezone = "Asia/Shanghai";
    settings.enabledChannels = ["webhook"];
    database.prepare(`INSERT INTO settings (user_id, settings_json, created_at, updated_at) VALUES (?, ?, ?, ?)`)
      .run("user-a", JSON.stringify(settings), "2026-09-16T00:00:00Z", "2026-09-16T00:00:00Z");
    database.prepare(`INSERT INTO task_completions (id, task_id, user_id, occurrence_date, completed_at, created_at)
      VALUES ('done-a', 'task-a', 'user-a', '2026-09-16', '2026-09-16T10:00:10Z', '2026-09-16T10:00:10Z')`).run();
    const env = envForDatabase(database);
    const now = new Date("2026-09-16T10:00:30Z");
    await runScheduledTaskNotifications(env, now);
    await runScheduledTaskNotifications(env, now);
    const job = database.prepare("SELECT source_type, source_id, occurrence_date, status, result_json FROM notification_jobs").get();
    expect(job).toMatchObject({ source_type: "task", source_id: "task-a", occurrence_date: "2026-09-16", status: "skipped" });
    expect(JSON.parse(String(job?.["result_json"]))).toMatchObject({ reason: "task_completed" });
    expect(database.prepare("SELECT COUNT(*) AS count FROM notification_jobs").get()?.["count"]).toBe(1);
    expect(channelMocks.sendChannels).not.toHaveBeenCalled();
  });

  it("sends repeat slots while incomplete and stops after completion", async () => {
    const database = migratedDatabase();
    insertUser(database, "user-a");
    insertTask(database, "task-a", "user-a");
    const settings = createDefaultAppSettings();
    settings.timezone = "Asia/Shanghai";
    settings.enabledChannels = ["webhook"];
    database.prepare(`INSERT INTO settings (user_id, settings_json, created_at, updated_at) VALUES (?, ?, ?, ?)`)
      .run("user-a", JSON.stringify(settings), "2026-09-16T00:00:00Z", "2026-09-16T00:00:00Z");
    channelMocks.sendChannels.mockResolvedValue({ attempted: ["webhook"], succeeded: ["webhook"], failed: [] });
    const env = envForDatabase(database);
    await runScheduledTaskNotifications(env, new Date("2026-09-16T10:00:30Z"));
    await runScheduledTaskNotifications(env, new Date("2026-09-16T10:30:30Z"));
    expect(channelMocks.sendChannels).toHaveBeenCalledTimes(2);
    database.prepare(`INSERT INTO task_completions (id, task_id, user_id, occurrence_date, completed_at, created_at)
      VALUES ('done-a', 'task-a', 'user-a', '2026-09-16', '2026-09-16T10:35:00Z', '2026-09-16T10:35:00Z')`).run();
    await runScheduledTaskNotifications(env, new Date("2026-09-16T11:00:30Z"));
    expect(channelMocks.sendChannels).toHaveBeenCalledTimes(2);
    expect(database.prepare("SELECT COUNT(*) AS count FROM notification_jobs WHERE status = 'sent'").get()?.["count"]).toBe(2);
    expect(database.prepare("SELECT COUNT(*) AS count FROM notification_jobs WHERE status = 'skipped'").get()?.["count"]).toBe(1);
  });

  it("sends independent reminders only on selected monthly dates", async () => {
    const database = migratedDatabase();
    insertUser(database, "user-a");
    insertTask(database, "task-a", "user-a");
    database.prepare(`UPDATE tasks SET recurrence_type = 'monthly', start_date = '2026-09-01',
      recurrence_config_json = '{"weekdays":[],"monthDays":[1,5,15]}', repeat_reminder_enabled = 0
      WHERE id = 'task-a'`).run();
    const settings = createDefaultAppSettings();
    settings.timezone = "Asia/Shanghai";
    settings.enabledChannels = ["webhook"];
    database.prepare(`INSERT INTO settings (user_id, settings_json, created_at, updated_at) VALUES (?, ?, ?, ?)`)
      .run("user-a", JSON.stringify(settings), "2026-09-16T00:00:00Z", "2026-09-16T00:00:00Z");
    channelMocks.sendChannels.mockResolvedValue({ attempted: ["webhook"], succeeded: ["webhook"], failed: [] });
    const env = envForDatabase(database);
    for (const day of [1, 2, 5, 15]) {
      await runScheduledTaskNotifications(env, new Date(`2026-10-${String(day).padStart(2, "0")}T10:00:30Z`));
    }
    expect(channelMocks.sendChannels).toHaveBeenCalledTimes(3);
    expect(database.prepare("SELECT occurrence_date FROM notification_jobs ORDER BY occurrence_date").all()).toEqual([
      { occurrence_date: "2026-10-01" }, { occurrence_date: "2026-10-05" }, { occurrence_date: "2026-10-15" },
    ]);
  });

  it("does not schedule disabled or deleted tasks", async () => {
    const database = migratedDatabase();
    insertUser(database, "user-a");
    insertTask(database, "task-a", "user-a");
    database.prepare("UPDATE tasks SET enabled = 0 WHERE id = 'task-a'").run();
    const env = envForDatabase(database);
    await runScheduledTaskNotifications(env, new Date("2026-09-16T10:00:30Z"));
    database.prepare("DELETE FROM tasks WHERE id = 'task-a'").run();
    await runScheduledTaskNotifications(env, new Date("2026-09-16T10:30:30Z"));
    expect(database.prepare("SELECT COUNT(*) AS count FROM notification_jobs").get()?.["count"]).toBe(0);
    expect(channelMocks.sendChannels).not.toHaveBeenCalled();
  });
});


describe("task backup restore", () => {
  it("restores more than 500 completions, supports skip/replace and isolates owners", async () => {
    const database = migratedDatabase();
    const env = envForDatabase(database);
    insertUser(database, "user-a");
    insertUser(database, "user-b");
    insertTask(database, "task-a", "user-a");
    insertTask(database, "unrelated", "user-b");
    const insert = database.prepare(`INSERT INTO task_completions
      (id, task_id, user_id, occurrence_date, completed_at, created_at) VALUES (?, 'task-a', 'user-a', ?, ?, ?)`);
    for (let i = 0; i < 501; i++) {
      const date = new Date(Date.UTC(2025, 0, 1 + i)).toISOString();
      insert.run(`done-${i}`, date.slice(0, 10), date, date);
    }
    const backup = await readTaskBackup(env, "user-a");
    expect(backup.completions).toHaveLength(501);
    const response = await readTaskCompletions(new Request("https://test/api/app/tasks/completions"), env);
    expect((await response.json() as { data: { completions: unknown[] } }).data.completions).toHaveLength(501);
    await env.DB.batch(await taskImportStatements(env, "user-b", backup, "skip"));
    expect((await readTaskBackup(env, "user-b")).completions).toHaveLength(501);
    const id = await importedTaskId("user-b", "task-a");
    database.prepare("UPDATE tasks SET title = 'Local edit' WHERE id = ?").run(id);
    expect(await taskImportStatements(env, "user-b", backup, "skip")).toEqual([]);
    expect((await getTask(env, "user-b", id))?.title).toBe("Local edit");
    await env.DB.batch(await taskImportStatements(env, "user-b", { ...backup, completions: [] }, "replace"));
    const restored = await readTaskBackup(env, "user-b");
    expect(restored.tasks).toHaveLength(2);
    expect(restored.completions).toHaveLength(0);
    expect((await getTask(env, "user-b", id))?.title).toBe("Submit report");
    expect((await readTaskBackup(env, "user-a")).completions).toHaveLength(501);
    await env.DB.batch(await taskImportStatements(env, "user-a", { ...backup, completions: [] }, "replace"));
    expect((await readTaskBackup(env, "user-a")).tasks).toHaveLength(1);
    expect((await readTaskBackup(env, "user-a")).completions).toHaveLength(0);
  });

  it("rejects duplicate or orphan completions and invalid task schedules", async () => {
    const database = migratedDatabase();
    insertUser(database, "user-a");
    insertTask(database, "task-a", "user-a");
    const backup = await readTaskBackup(envForDatabase(database), "user-a");
    const completion = { id: "done", taskId: "task-a", title: "Report", occurrenceDate: "2026-09-16", completedAt: "2026-09-16T00:00:00Z", createdAt: "2026-09-16T00:00:00Z" };
    expect(taskBackupSchema.safeParse({ ...backup, completions: [completion, completion] }).success).toBe(false);
    expect(taskBackupSchema.safeParse({ tasks: [], completions: [completion] }).success).toBe(false);
    expect(taskBackupSchema.safeParse({ ...backup, tasks: [{ ...backup.tasks[0], timezone: "Invalid/Zone" }] }).success).toBe(false);
  });
});

it("rolls back task replacement when completion restoration fails", async () => {
  const database = migratedDatabase();
  const env = envForDatabase(database);
  insertUser(database, "user-a");
  insertTask(database, "task-a", "user-a");
  const backup = await readTaskBackup(env, "user-a");
  backup.tasks[0]!.title = "Backup title";
  backup.completions.push({ id: "done", taskId: "task-a", title: "Backup title", occurrenceDate: "2026-09-16",
    completedAt: "2026-09-16T00:00:00Z", createdAt: "2026-09-16T00:00:00Z" });
  database.exec("CREATE TRIGGER fail_restore BEFORE INSERT ON task_completions BEGIN SELECT RAISE(ABORT, 'test failure'); END");
  const statements = await taskImportStatements(env, "user-a", backup, "replace");
  await expect(env.DB.batch(statements)).rejects.toThrow("test failure");
  expect((await getTask(env, "user-a", "task-a"))?.title).toBe("Submit report");
});

it("accepts the task snapshot through the import API", async () => {
  const database = migratedDatabase();
  const env = envForDatabase(database);
  insertUser(database, "user-a");
  insertTask(database, "task-a", "user-a");
  const backup = await readTaskBackup(env, "user-a");
  backup.tasks[0]!.title = "Restored through API";
  const request = new Request("https://test/api/app/import/apply", { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ payload: { source: "renewlet", subscriptions: [], taskBackup: backup }, conflictMode: "replace" }) });
  expect((await applyImport(request, env)).status).toBe(200);
  expect((await getTask(env, "user-a", "task-a"))?.title).toBe("Restored through API");
});

it("sends both channels once without calculating display-only next occurrences during cron", async () => {
  const database = migratedDatabase();
  insertUser(database, "user-a");
  for (let index = 0; index < 17; index += 1) {
    insertTask(database, `task-future-${index}`, "user-a");
  }
  database.prepare("UPDATE tasks SET recurrence_type = 'monthly', start_date = '2026-10-01'").run();
  insertTask(database, "task-due", "user-a");
  const settings = createDefaultAppSettings();
  settings.enabledChannels = ["wechat", "email"];
  database.prepare("INSERT INTO settings (user_id, settings_json, created_at, updated_at) VALUES (?, ?, ?, ?)")
    .run("user-a", JSON.stringify(settings), "2026-09-16T00:00:00Z", "2026-09-16T00:00:00Z");
  channelMocks.sendChannels.mockResolvedValue({ attempted: ["wechat", "email"], succeeded: ["wechat", "email"], failed: [] });
  const nextOccurrence = vi.spyOn(taskSchedule, "nextTaskOccurrenceDate");
  try {
    const env = envForDatabase(database);
    const now = new Date("2026-09-16T10:00:30Z");
    await runScheduledTaskNotifications(env, now);
    await runScheduledTaskNotifications(env, now);
    expect(nextOccurrence).not.toHaveBeenCalled();
    expect(channelMocks.sendChannels).toHaveBeenCalledTimes(1);
    expect(channelMocks.sendChannels.mock.calls[0]?.[1]).toEqual(["wechat", "email"]);
    const jobs = database.prepare("SELECT source_id, status, result_json FROM notification_jobs").all();
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({ source_id: "task-due", status: "sent" });
    expect(JSON.parse(String(jobs[0]?.["result_json"])).channels.succeeded).toEqual(["wechat", "email"]);
  } finally {
    nextOccurrence.mockRestore();
  }
});

describe("task calendar visibility and early completion", () => {
  it("defaults migrated tasks to visible and preserves hiding through update and backup restore", async () => {
    const database = migratedDatabase("0044_public_status_filters.sql");
    insertUser(database, "user-a");
    insertTask(database, "task-a", "user-a");
    database.exec(readFileSync(resolve(import.meta.dirname, "../migrations/0045_task_show_in_calendar.sql"), "utf8"));
    database.exec(readFileSync(resolve(import.meta.dirname, "../migrations/0046_task_subtasks.sql"), "utf8"));
    const env = envForDatabase(database);
    expect(toApiTask((await getTask(env, "user-a", "task-a"))!).showInCalendar).toBe(true);
    await updateTask(new Request("https://example.test/api/app/tasks/task-a", {
      method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ showInCalendar: false }),
    }), env, "task-a");
    const backup = await readTaskBackup(env, "user-a");
    expect(backup.tasks[0]?.showInCalendar).toBe(false);
    database.prepare("UPDATE tasks SET show_in_calendar = 1 WHERE id = 'task-a'").run();
    await env.DB.batch(await taskImportStatements(env, "user-a", backup, "replace"));
    expect(toApiTask((await getTask(env, "user-a", "task-a"))!).showInCalendar).toBe(false);
    expect(database.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
  });

  it("completes and cancels a future occurrence without changing today and rejects invalid dates", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-16T10:00:00Z"));
    const database = migratedDatabase();
    insertUser(database, "user-a");
    insertTask(database, "task-a", "user-a");
    const env = envForDatabase(database);
    const request = new Request("https://example.test");
    await completeTaskOccurrence(request, env, "task-a", "2026-09-17");
    await completeTaskOccurrence(request, env, "task-a", "2026-09-17");
    expect(database.prepare("SELECT occurrence_date FROM task_completions").all()).toEqual([{ occurrence_date: "2026-09-17" }]);
    for (const date of ["2026-09-15", "2026-99-99", "not-a-date"]) {
      await expect(completeTaskOccurrence(request, env, "task-a", date)).rejects.toMatchObject({ status: 400 });
    }
    database.prepare("UPDATE tasks SET recurrence_type = 'weekly' WHERE id = 'task-a'").run();
    await expect(completeTaskOccurrence(request, env, "task-a", "2026-09-18")).rejects.toMatchObject({ status: 400 });
    database.prepare("UPDATE tasks SET recurrence_type = 'daily' WHERE id = 'task-a'").run();
    await uncompleteTaskOccurrence(request, env, "task-a", "2026-09-17");
    expect(database.prepare("SELECT COUNT(*) AS count FROM task_completions").get()?.["count"]).toBe(0);
  });
});


describe("subtask check-ins", () => {
  const children = Array.from({ length: 6 }, (_, index) => ({ id: `card-${index}`, title: `Test card ${index + 1}` }));
  const request = new Request("https://example.test");
  async function setup() {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-16T10:00:00Z"));
    const database = migratedDatabase();
    insertUser(database, "user-a");
    insertTask(database, "task-a", "user-a");
    const env = envForDatabase(database);
    await updateTask(new Request("https://example.test", { method: "PATCH", body: JSON.stringify({ subtasks: children }) }), env, "task-a");
    return { database, env };
  }

  it("automatically completes the parent, reopens it on uncheck, and supports parent select-all per date", async () => {
    const { database, env } = await setup();
    const parents = () => Number(database.prepare("SELECT COUNT(*) AS count FROM task_completions").get()?.["count"]);
    for (const child of children.slice(0, 5)) await setTaskSubtaskCompleted(request, env, "task-a", child.id, "2026-09-16", true);
    expect(parents()).toBe(0);
    await setTaskSubtaskCompleted(request, env, "task-a", "card-5", "2026-09-16", true);
    expect(parents()).toBe(1);
    await setTaskSubtaskCompleted(request, env, "task-a", "card-5", "2026-09-16", false);
    expect(parents()).toBe(0);
    await completeTaskOccurrence(request, env, "task-a", "2026-09-16");
    expect(parents()).toBe(1);
    expect(database.prepare("SELECT COUNT(*) AS count FROM task_subtask_completions").get()?.["count"]).toBe(6);
    await setTaskSubtaskCompleted(request, env, "task-a", "card-0", "2026-09-17", true);
    expect(parents()).toBe(1);
    await uncompleteTaskOccurrence(request, env, "task-a", "2026-09-16");
    expect(parents()).toBe(0);
    expect(database.prepare("SELECT subtask_id, occurrence_date FROM task_subtask_completions").all()).toEqual([{ subtask_id: "card-0", occurrence_date: "2026-09-17" }]);
    await expect(setTaskSubtaskCompleted(request, env, "task-a", "missing", "2026-09-16", true)).rejects.toMatchObject({ status: 404 });
    insertUser(database, "user-b");
    insertTask(database, "other-task", "user-b");
    await expect(setTaskSubtaskCompleted(request, env, "other-task", "card-0", "2026-09-16", true)).rejects.toMatchObject({ status: 404 });
  });

  it("keeps progress when renaming, reconciles additions/removals and round-trips partial progress", async () => {
    const { env } = await setup();
    await setTaskSubtaskCompleted(request, env, "task-a", "card-0", "2026-09-16", true);
    const backup = await readTaskBackup(env, "user-a");
    expect(backup.subtaskCompletions).toHaveLength(1);
    await completeTaskOccurrence(request, env, "task-a", "2026-09-16");
    await env.DB.batch(await taskImportStatements(env, "user-a", backup, "skip"));
    expect((await readTaskBackup(env, "user-a")).subtaskCompletions).toHaveLength(6);
    await env.DB.batch(await taskImportStatements(env, "user-a", backup, "replace"));
    expect((await readTaskBackup(env, "user-a")).subtaskCompletions).toHaveLength(1);
    expect((await readTaskBackup(env, "user-a")).completions).toHaveLength(0);
    const patch = (subtasks: typeof children) => updateTask(new Request("https://example.test", { method: "PATCH", body: JSON.stringify({ subtasks }) }), env, "task-a");
    await patch([{ id: "card-0", title: "Renamed card" }]);
    expect((await readTaskBackup(env, "user-a")).completions).toHaveLength(1);
    await patch([{ id: "card-0", title: "Renamed card" }, { id: "new-card", title: "New card" }]);
    expect((await readTaskBackup(env, "user-a")).completions).toHaveLength(0);
    expect(taskBackupSchema.safeParse({ ...backup, subtaskCompletions: [{ ...backup.subtaskCompletions[0], subtaskId: "missing" }] }).success).toBe(false);
    expect(taskBackupSchema.parse({ tasks: backup.tasks.map(({ subtasks, ...task }) => task), completions: [] }).subtaskCompletions).toEqual([]);
  });

  it("allows completing past parent and child occurrences", async () => {
    const { env } = await setup();
    vi.setSystemTime(new Date("2026-09-18T10:00:00Z"));
    await completeTaskOccurrence(request, env, "task-a", "2026-09-16");
    expect((await readTaskBackup(env, "user-a")).subtaskCompletions).toHaveLength(6);
    await setTaskSubtaskCompleted(request, env, "task-a", "card-0", "2026-09-16", false);
    expect((await readTaskBackup(env, "user-a")).completions).toHaveLength(0);
    await setTaskSubtaskCompleted(request, env, "task-a", "card-0", "2026-09-16", true);
    expect((await readTaskBackup(env, "user-a")).completions[0]?.occurrenceDate).toBe("2026-09-16");
    await uncompleteTaskOccurrence(request, env, "task-a", "2026-09-16");
    expect((await readTaskBackup(env, "user-a")).subtaskCompletions).toHaveLength(0);
  });

  it("rolls back the child check-in if automatic parent completion fails", async () => {
    const { database, env } = await setup();
    for (const child of children.slice(0, 5)) await setTaskSubtaskCompleted(request, env, "task-a", child.id, "2026-09-16", true);
    database.exec("CREATE TRIGGER fail_parent BEFORE INSERT ON task_completions BEGIN SELECT RAISE(ABORT, 'parent failure'); END");
    await expect(setTaskSubtaskCompleted(request, env, "task-a", "card-5", "2026-09-16", true)).rejects.toThrow("parent failure");
    expect((await readTaskBackup(env, "user-a")).subtaskCompletions).toHaveLength(5);
  });

  it("keeps past completion history when adding a new subtask", async () => {
    const { env } = await setup();
    await completeTaskOccurrence(request, env, "task-a", "2026-09-16");
    vi.setSystemTime(new Date("2026-09-17T10:00:00Z"));
    await updateTask(new Request("https://example.test", { method: "PATCH", body: JSON.stringify({
      subtasks: [...children, { id: "new-card", title: "New card" }],
    }) }), env, "task-a");
    expect((await readTaskBackup(env, "user-a")).completions.map((item) => item.occurrenceDate)).toEqual(["2026-09-16"]);
  });

  it("notifies only unfinished children and stops after the final check-in", async () => {
    const { database, env } = await setup();
    const settings = createDefaultAppSettings();
    settings.timezone = "Asia/Shanghai";
    settings.enabledChannels = ["webhook"];
    database.prepare("INSERT INTO settings (user_id, settings_json, created_at, updated_at) VALUES (?, ?, ?, ?)")
      .run("user-a", JSON.stringify(settings), "2026-09-16T00:00:00Z", "2026-09-16T00:00:00Z");
    channelMocks.sendChannels.mockResolvedValue({ attempted: ["webhook"], succeeded: ["webhook"], failed: [] });
    await setTaskSubtaskCompleted(request, env, "task-a", "card-0", "2026-09-16", true);
    await runScheduledTaskNotifications(env, new Date("2026-09-16T10:00:30Z"));
    const content = channelMocks.sendChannels.mock.calls[0]?.[3].content as string;
    expect(content).not.toContain("Test card 1");
    for (const child of children.slice(1)) expect(content).toContain(child.title);
    await completeTaskOccurrence(request, env, "task-a", "2026-09-16");
    await runScheduledTaskNotifications(env, new Date("2026-09-16T10:30:30Z"));
    expect(channelMocks.sendChannels).toHaveBeenCalledTimes(1);
  });
});
