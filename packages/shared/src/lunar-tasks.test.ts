import { describe, expect, it } from "vitest";
import { taskCreateBodySchema, taskBackupSchema } from "./schemas/tasks";
import { lunarDateParts } from "./lunar-tasks";
import { getTaskReminderDecision, isTaskOccurrenceOnDate, nextTaskOccurrenceDate } from "./tasks";

const base = {
  title: "Birthday", enabled: true, showInCalendar: true, subtasks: [], timezone: "Asia/Shanghai",
  reminderTime: "09:00", recurrenceType: "yearly" as const,
  recurrenceConfig: { weekdays: [], calendar: "lunar" as const, yearDates: ["01-01"] },
  repeatReminderEnabled: true, repeatReminderIntervalMinutes: 30,
  startDate: "2025-01-01", endDate: null,
};

describe("lunar task recurrence", () => {
  it("matches the Hong Kong Observatory new-year dates, including 2027 where Intl differs", () => {
    // https://www.hko.gov.hk/en/gts/time/calendar/pdf/files/2027e.pdf
    expect(lunarDateParts("2027-02-06")).toEqual({ year: 2027, month: 1, day: 1, leap: false });
    expect(nextTaskOccurrenceDate(base, "2026-02-18")).toBe("2027-02-06");
    expect(isTaskOccurrenceOnDate(base, "2027-02-07")).toBe(false);
  });

  it("uses lunar month days for both regular and leap months", () => {
    const monthly = { ...base, recurrenceType: "monthly" as const, recurrenceConfig: { weekdays: [], calendar: "lunar" as const, monthDays: [1, 15] } };
    expect(isTaskOccurrenceOnDate(monthly, "2026-03-19")).toBe(true);
    expect(isTaskOccurrenceOnDate(monthly, "2026-04-02")).toBe(true);
    expect(isTaskOccurrenceOnDate(monthly, "2025-07-25")).toBe(true);
    expect(isTaskOccurrenceOnDate(monthly, "2026-03-20")).toBe(false);
  });

  it("skips or clips missing thirtieth days without spilling into the next month", () => {
    const config = { weekdays: [], calendar: "lunar" as const, monthDays: [30], missingDatePolicy: "skip" as const };
    const monthly = { ...base, recurrenceType: "monthly" as const, recurrenceConfig: config };
    expect(isTaskOccurrenceOnDate(monthly, "2026-03-18")).toBe(true);
    expect(isTaskOccurrenceOnDate(monthly, "2026-04-16")).toBe(false);
    const nearest = { ...monthly, recurrenceConfig: { ...config, missingDatePolicy: "nearest" as const } };
    expect(isTaskOccurrenceOnDate(nearest, "2026-04-16")).toBe(true);
    expect(isTaskOccurrenceOnDate(nearest, "2026-04-17")).toBe(false);
    expect(isTaskOccurrenceOnDate(nearest, "2026-03-17")).toBe(false);
  });

  it("preserves leap-month identity and applies the selected policy in other years", () => {
    const config = { weekdays: [], calendar: "lunar" as const, yearDates: ["06L-01"], missingDatePolicy: "skip" as const };
    const yearly = { ...base, recurrenceConfig: config };
    expect(isTaskOccurrenceOnDate(yearly, "2025-07-25")).toBe(true);
    expect(isTaskOccurrenceOnDate(yearly, "2026-07-14")).toBe(false);
    const next = nextTaskOccurrenceDate(yearly, "2025-07-26");
    expect(next).not.toBeNull();
    expect(next! > "2035-07-26").toBe(true);
    const nearest = { ...yearly, recurrenceConfig: { ...config, missingDatePolicy: "nearest" as const } };
    expect(isTaskOccurrenceOnDate(nearest, "2026-07-14")).toBe(true);
    expect(isTaskOccurrenceOnDate(nearest, "2025-06-25")).toBe(false);
  });

  it("uses lunar start-date anchors and respects end dates and task timezones", () => {
    const anchor = { ...base, startDate: "2026-02-17", recurrenceConfig: { weekdays: [], calendar: "lunar" as const } };
    expect(nextTaskOccurrenceDate(anchor, "2026-02-18")).toBe("2027-02-06");
    expect(nextTaskOccurrenceDate({ ...anchor, endDate: "2027-02-05" }, "2026-02-18")).toBeNull();
    expect(getTaskReminderDecision(base, new Date("2026-02-17T01:30:20Z"))).toMatchObject({ occurrenceDate: "2026-02-17", repeatIndex: 1 });
    expect(getTaskReminderDecision(base, new Date("2026-02-18T01:00:00Z"))).toBeNull();
  });

  it("validates lunar dates and requires an explicit missing-date policy when needed", () => {
    const { timezone, ...body } = base;
    expect(timezone).toBe("Asia/Shanghai");
    const config = { weekdays: [], calendar: "lunar", yearDates: ["02-30"] };
    expect(taskCreateBodySchema.safeParse({ ...body, recurrenceConfig: config }).success).toBe(false);
    const result = taskCreateBodySchema.parse({ ...body, recurrenceConfig: { ...config, missingDatePolicy: "nearest" } });
    expect(result.recurrenceConfig.yearDates).toEqual(["02-30"]);
    expect(taskCreateBodySchema.safeParse({ ...body, recurrenceType: "daily" }).success).toBe(false);
    expect(taskCreateBodySchema.safeParse({ ...body, recurrenceConfig: { weekdays: [], yearDates: ["02-30"] } }).success).toBe(false);
    expect(taskCreateBodySchema.safeParse({ ...body, recurrenceConfig: { ...config, yearDates: ["13-01"], missingDatePolicy: "skip" } }).success).toBe(false);
    const backup = { tasks: [{ ...base, ...result, id: "lunar-1", createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z" }], completions: [] };
    expect(taskBackupSchema.parse(backup).tasks[0]?.recurrenceConfig).toEqual(result.recurrenceConfig);
  });
});
