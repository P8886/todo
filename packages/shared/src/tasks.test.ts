import { describe, expect, it } from "vitest";
import type { ApiTask } from "./schemas/tasks";
import {
  getTaskReminderDecision,
  isTaskOccurrenceOnDate,
  nextTaskOccurrenceDate,
  taskLocalDate,
} from "./tasks";

function task(patch: Partial<ApiTask> = {}): ApiTask {
  return {
    id: "task-1",
    title: "Submit report",
    enabled: true,
    showInCalendar: true,
    subtasks: [],
    timezone: "Asia/Shanghai",
    reminderTime: "18:00",
    recurrenceType: "daily",
    recurrenceConfig: { weekdays: [] },
    repeatReminderEnabled: true,
    repeatReminderIntervalMinutes: 30,
    startDate: "2026-09-16",
    endDate: null,
    createdAt: "2026-09-16T00:00:00Z",
    updatedAt: "2026-09-16T00:00:00Z",
    ...patch,
  };
}

describe("task recurrence", () => {
  it("calculates one-time, daily and weekly occurrences", () => {
    expect(isTaskOccurrenceOnDate(task({ recurrenceType: "none" }), "2026-09-16")).toBe(true);
    expect(isTaskOccurrenceOnDate(task({ recurrenceType: "none" }), "2026-09-17")).toBe(false);
    expect(isTaskOccurrenceOnDate(task(), "2026-09-17")).toBe(true);
    expect(isTaskOccurrenceOnDate(task({ recurrenceType: "weekly" }), "2026-09-23")).toBe(true);
    expect(isTaskOccurrenceOnDate(task({ recurrenceType: "weekly" }), "2026-09-24")).toBe(false);
  });

  it("supports weekdays, custom weekdays and month-end anchors", () => {
    expect(isTaskOccurrenceOnDate(task({ recurrenceType: "weekdays" }), "2026-09-19")).toBe(false);
    expect(isTaskOccurrenceOnDate(task({ recurrenceType: "custom-weekly", recurrenceConfig: { weekdays: [2, 4] } }), "2026-09-17")).toBe(true);
    expect(isTaskOccurrenceOnDate(task({ recurrenceType: "monthly", startDate: "2026-01-31" }), "2026-02-28")).toBe(true);
    expect(nextTaskOccurrenceDate(task({ recurrenceType: "monthly", startDate: "2026-01-31" }), "2026-02-01")).toBe("2026-02-28");
  });

  it("respects start and end dates", () => {
    const value = task({ startDate: "2026-09-17", endDate: "2026-09-18" });
    expect(isTaskOccurrenceOnDate(value, "2026-09-16")).toBe(false);
    expect(isTaskOccurrenceOnDate(value, "2026-09-18")).toBe(true);
    expect(nextTaskOccurrenceDate(value, "2026-09-19")).toBeNull();
  });
});

describe("task reminder schedule", () => {
  it("uses the task timezone instead of the UTC date", () => {
    expect(taskLocalDate(new Date("2026-09-16T16:30:00Z"), "Asia/Shanghai")).toBe("2026-09-17");
  });

  it("returns the first and repeated reminder slots", () => {
    expect(getTaskReminderDecision(task(), new Date("2026-09-16T10:00:30Z"))?.repeatIndex).toBe(0);
    expect(getTaskReminderDecision(task(), new Date("2026-09-16T10:30:30Z"))?.repeatIndex).toBe(1);
  });

  it("does not carry a 23:30 occurrence across local midnight", () => {
    const late = task({ reminderTime: "23:30" });
    expect(getTaskReminderDecision(late, new Date("2026-09-16T15:30:30Z"))?.repeatIndex).toBe(0);
    expect(getTaskReminderDecision(late, new Date("2026-09-16T16:00:30Z"))).toBeNull();
  });
});
