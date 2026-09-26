import { describe, expect, it } from "vitest";
import { taskReminderPresetDateTime } from "./task-reminder-presets";

describe("task reminder presets", () => {
  it("updates both date and time when a short delay crosses midnight", () => {
    const now = new Date("2026-09-26T15:55:00Z");
    expect(taskReminderPresetDateTime("now", "Asia/Shanghai", now)).toEqual({ startDate: "2026-09-26", reminderTime: "23:55" });
    expect(taskReminderPresetDateTime("fiveMinutes", "Asia/Shanghai", now)).toEqual({ startDate: "2026-09-27", reminderTime: "00:00" });
    expect(taskReminderPresetDateTime("tenMinutes", "Asia/Shanghai", now)).toEqual({ startDate: "2026-09-27", reminderTime: "00:05" });
    expect(taskReminderPresetDateTime("thirtyMinutes", "Asia/Shanghai", now)).toEqual({ startDate: "2026-09-27", reminderTime: "00:25" });
  });

  it("keeps the same local time tomorrow across daylight saving time", () => {
    const now = new Date("2026-03-07T17:00:00Z");
    expect(taskReminderPresetDateTime("tomorrowSameTime", "America/New_York", now)).toEqual({
      startDate: "2026-03-08",
      reminderTime: "12:00",
    });
  });
});
