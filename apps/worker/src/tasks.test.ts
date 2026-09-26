import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createDefaultAppSettings } from "@renewlet/shared/settings-defaults";
import type { Env, TaskRow } from "./types";
import { getTask, toApiTask } from "./tasks";
import { runScheduledTaskNotifications } from "./task-notifications";

const channelMocks = vi.hoisted(() => ({ sendChannels: vi.fn() }));
vi.mock("./notification-channel-send", () => ({ sendChannels: channelMocks.sendChannels }));

const databases: DatabaseSync[] = [];
afterEach(() => {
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
