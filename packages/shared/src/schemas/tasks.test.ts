import { describe, expect, it } from "vitest";
import { taskCreateBodySchema, taskUpdateBodySchema } from "./tasks";

describe("task schemas", () => {
  it("accepts a one-minute repeat reminder interval", () => {
    const result = taskCreateBodySchema.safeParse({
      title: "Test",
      enabled: true,
      reminderTime: "16:20",
      recurrenceType: "none",
      recurrenceConfig: { weekdays: [] },
      repeatReminderEnabled: true,
      repeatReminderIntervalMinutes: 1,
      startDate: "2026-09-26",
      endDate: null,
    });

    expect(result.success).toBe(true);
    if (result.success) expect(result.data.showInCalendar).toBe(true);
  });
});

it("does not reset calendar visibility when updating another task field", () => {
  expect(taskUpdateBodySchema.parse({ title: "Renamed" })).toEqual({ title: "Renamed" });
  expect(taskUpdateBodySchema.parse({ showInCalendar: false })).toEqual({ showInCalendar: false });
});
