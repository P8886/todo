import { describe, expect, it } from "vitest";
import { taskCreateBodySchema } from "./tasks";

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
  });
});
