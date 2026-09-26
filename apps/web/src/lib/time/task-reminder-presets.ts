import { Temporal } from "@js-temporal/polyfill";

export type TaskReminderPreset = "now" | "fiveMinutes" | "tenMinutes" | "thirtyMinutes" | "tomorrowSameTime";

export function taskReminderPresetDateTime(preset: TaskReminderPreset, timeZone: string, now: Date) {
  let dateTime = Temporal.Instant.fromEpochMilliseconds(now.getTime()).toZonedDateTimeISO(timeZone);
  switch (preset) {
    case "fiveMinutes":
      dateTime = dateTime.add({ minutes: 5 });
      break;
    case "tenMinutes":
      dateTime = dateTime.add({ minutes: 10 });
      break;
    case "thirtyMinutes":
      dateTime = dateTime.add({ minutes: 30 });
      break;
    case "tomorrowSameTime":
      dateTime = dateTime.add({ days: 1 });
      break;
  }
  return {
    startDate: dateTime.toPlainDate().toString(),
    reminderTime: `${String(dateTime.hour).padStart(2, "0")}:${String(dateTime.minute).padStart(2, "0")}`,
  };
}
