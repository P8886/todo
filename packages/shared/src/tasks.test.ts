import { describe, expect, it } from "vitest";
import { apiTaskSchema, type ApiTask } from "./schemas/tasks";
import {
  getTaskReminderDecision,
  isTaskOccurrenceOnDate,
  nextTaskOccurrenceDate,
  taskLocalDate,
  taskScheduleOccurrence,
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
  it("skips National Day reminders and schedules makeup weekends", () => {
    const work = task({ recurrenceType: "weekdays" });
    expect(isTaskOccurrenceOnDate(work, "2026-10-01")).toBe(false);
    expect(nextTaskOccurrenceDate(work, "2026-10-01")).toBe("2026-10-08");
    expect(isTaskOccurrenceOnDate(work, "2026-10-10")).toBe(true);
    expect(getTaskReminderDecision(work, new Date("2026-10-01T10:00:30Z"))).toBeNull();
    expect(getTaskReminderDecision(work, new Date("2026-10-01T10:30:30Z"))).toBeNull();
    expect(getTaskReminderDecision(work, new Date("2026-10-10T10:00:30Z"))?.due).toBe(true);
    expect(isTaskOccurrenceOnDate(task(), "2026-10-01")).toBe(true);
    expect(isTaskOccurrenceOnDate(task({ recurrenceType: "weekly", recurrenceConfig: { weekdays: [4] } }), "2026-10-01")).toBe(true);
  });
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

  it("schedules separate selected weekdays and month days", () => {
    const weekly = task({ recurrenceType: "weekly", recurrenceConfig: { weekdays: [1, 5] } });
    expect(isTaskOccurrenceOnDate(weekly, "2026-09-18")).toBe(true);
    expect(isTaskOccurrenceOnDate(weekly, "2026-09-21")).toBe(true);
    expect(isTaskOccurrenceOnDate(weekly, "2026-09-16")).toBe(false);

    const monthly = task({ recurrenceType: "monthly", startDate: "2026-09-01",
      recurrenceConfig: { weekdays: [], monthDays: [1, 5, 15] } });
    expect(nextTaskOccurrenceDate(monthly, "2026-10-01", false)).toBe("2026-10-05");
    expect(nextTaskOccurrenceDate(monthly, "2026-10-05", false)).toBe("2026-10-15");
    expect(isTaskOccurrenceOnDate(monthly, "2026-10-06")).toBe(false);
    expect(getTaskReminderDecision(monthly, new Date("2026-10-05T10:00:30Z"))?.occurrenceDate).toBe("2026-10-05");
    expect(getTaskReminderDecision(monthly, new Date("2026-10-06T10:00:30Z"))).toBeNull();
  });

  it("clips selected month days and leap dates to the last existing day", () => {
    const monthly = task({ recurrenceType: "monthly", startDate: "2026-01-01",
      recurrenceConfig: { weekdays: [], monthDays: [29, 31] } });
    expect(isTaskOccurrenceOnDate(monthly, "2026-02-28")).toBe(true);
    expect(isTaskOccurrenceOnDate(monthly, "2026-02-27")).toBe(false);
    expect(nextTaskOccurrenceDate(monthly, "2026-02-28", false)).toBe("2026-03-29");

    const yearly = task({ recurrenceType: "yearly", startDate: "2024-01-01",
      recurrenceConfig: { weekdays: [], yearDates: ["02-29", "12-31"] } });
    expect(isTaskOccurrenceOnDate(yearly, "2024-02-28")).toBe(false);
    expect(isTaskOccurrenceOnDate(yearly, "2024-02-29")).toBe(true);
    expect(isTaskOccurrenceOnDate(yearly, "2025-02-28")).toBe(true);
    expect(isTaskOccurrenceOnDate(yearly, "2025-12-31")).toBe(true);
    expect(nextTaskOccurrenceDate(yearly, "2025-01-01")).toBe("2025-02-28");
    expect(isTaskOccurrenceOnDate(task({ recurrenceType: "yearly", startDate: "2024-02-29" }), "2025-02-28")).toBe(true);
  });

  it("rejects invalid or duplicate selected dates", () => {
    expect(apiTaskSchema.safeParse(task({ recurrenceType: "monthly",
      recurrenceConfig: { weekdays: [], monthDays: [1, 1] } })).success).toBe(false);
    expect(apiTaskSchema.safeParse(task({ recurrenceType: "yearly",
      recurrenceConfig: { weekdays: [], yearDates: ["02-30"] } })).success).toBe(false);
    expect(apiTaskSchema.safeParse(task({ recurrenceType: "yearly",
      recurrenceConfig: { weekdays: [], yearDates: ["02-29", "12-31"] } })).success).toBe(true);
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

  it("recomputes the UTC schedule when date, timezone or reminder time changes", () => {
    const value = task();
    expect(taskScheduleOccurrence(value, "2026-09-16").scheduledInstantUtc).toBe("2026-09-16T10:00:00Z");
    expect(taskScheduleOccurrence(value, "2026-09-17").scheduledInstantUtc).toBe("2026-09-17T10:00:00Z");
    expect(taskScheduleOccurrence(task({ timezone: "UTC" }), "2026-09-16").scheduledInstantUtc).toBe("2026-09-16T18:00:00Z");
    expect(taskScheduleOccurrence(task({ reminderTime: "19:00" }), "2026-09-16").scheduledInstantUtc).toBe("2026-09-16T11:00:00Z");
    expect(taskScheduleOccurrence(value, "2026-09-16").scheduledInstantUtc).toBe("2026-09-16T10:00:00Z");
  });

  it("keeps hourly reminders anchored to the original 08:30 schedule", () => {
    const hourly = task({ reminderTime: "08:30", repeatReminderIntervalMinutes: 60 });
    expect(getTaskReminderDecision(hourly, new Date("2026-09-30T02:30:15Z"))).toMatchObject({
      repeatIndex: 2, scheduledInstantUtc: "2026-09-30T02:30:00Z",
    });
    expect(getTaskReminderDecision(hourly, new Date("2026-09-30T03:30:15Z"))).toMatchObject({
      repeatIndex: 3, scheduledInstantUtc: "2026-09-30T03:30:00Z",
    });
    expect(getTaskReminderDecision(hourly, new Date("2026-09-30T02:33:00Z"))).toBeNull();
  });

  it("keeps hourly intervals across skipped and repeated daylight-saving hours", () => {
    const spring = task({ timezone: "America/New_York", startDate: "2026-03-01", reminderTime: "01:30", repeatReminderIntervalMinutes: 60 });
    const autumn = task({ timezone: "America/New_York", startDate: "2026-10-01", reminderTime: "01:30", repeatReminderIntervalMinutes: 60 });
    expect(getTaskReminderDecision(spring, new Date("2026-03-08T07:30:15Z"))).toMatchObject({
      occurrenceDate: "2026-03-08", repeatIndex: 1, scheduledInstantUtc: "2026-03-08T07:30:00Z",
    });
    expect(getTaskReminderDecision(autumn, new Date("2026-11-01T06:30:15Z"))).toMatchObject({
      occurrenceDate: "2026-11-01", repeatIndex: 1, scheduledInstantUtc: "2026-11-01T06:30:00Z",
    });
  });

  it("does not carry a 23:30 occurrence across local midnight", () => {
    const late = task({ reminderTime: "23:30" });
    expect(getTaskReminderDecision(late, new Date("2026-09-16T15:30:30Z"))?.repeatIndex).toBe(0);
    expect(getTaskReminderDecision(late, new Date("2026-09-16T16:00:30Z"))).toBeNull();
  });
});
