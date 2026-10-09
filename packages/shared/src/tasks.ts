import { Temporal } from "@js-temporal/polyfill";
import type { ApiTask } from "./schemas/tasks";
import { isChinaWorkday } from "./workday-calendar";
import { isLunarTaskOccurrence, nextLunarTaskOccurrenceDate } from "./lunar-tasks";

const taskDateFormatters = new Map<string, Intl.DateTimeFormat>();
const taskScheduleInstants = new Map<string, string>();

export interface TaskScheduleOccurrence {
  occurrenceDate: string;
  scheduledLocalTime: string;
  timeZone: string;
  scheduledInstantUtc: string;
}

export interface TaskReminderDecision extends TaskScheduleOccurrence {
  due: boolean;
  repeatIndex: number;
}

type TaskScheduleInput = Pick<
  ApiTask,
  | "startDate"
  | "endDate"
  | "reminderTime"
  | "recurrenceType"
  | "recurrenceConfig"
  | "repeatReminderEnabled"
  | "repeatReminderIntervalMinutes"
  | "timezone"
  | "workdayCalendar"
>;

export function taskLocalDate(now: Date, timezone: string): string {
  let formatter = taskDateFormatters.get(timezone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" });
    taskDateFormatters.set(timezone, formatter);
  }
  const parts = Object.fromEntries(formatter.formatToParts(now).map((part) => [part.type, part.value]));
  return `${parts["year"]}-${parts["month"]}-${parts["day"]}`;
}

export function isTaskOccurrenceOnDate(task: TaskScheduleInput, date: string): boolean {
  if (date < task.startDate || task.endDate && date > task.endDate) return false;
  if (task.recurrenceType === "none") return date === task.startDate;
  if (task.recurrenceType === "daily") return true;
  if (task.recurrenceConfig.calendar === "lunar" && (task.recurrenceType === "monthly" || task.recurrenceType === "yearly")) {
    return isLunarTaskOccurrence(task, date);
  }
  const current = Temporal.PlainDate.from(date);
  const start = Temporal.PlainDate.from(task.startDate);
  switch (task.recurrenceType) {
    case "weekdays":
      return isChinaWorkday(date, task.workdayCalendar);
    case "weekly":
      return task.recurrenceConfig.weekdays.length > 0
        ? task.recurrenceConfig.weekdays.includes(current.dayOfWeek)
        : current.dayOfWeek === start.dayOfWeek;
    case "custom-weekly":
      return task.recurrenceConfig.weekdays.includes(current.dayOfWeek);
    case "monthly":
      if (task.recurrenceConfig.monthDays === undefined || task.recurrenceConfig.monthDays.length === 0) {
        return current.day === Math.min(start.day, current.daysInMonth);
      }
      return task.recurrenceConfig.monthDays.some((day) => current.day === Math.min(day, current.daysInMonth));
    case "yearly": {
      const monthDay = `${String(current.month).padStart(2, "0")}-${String(current.day).padStart(2, "0")}`;
      const leapFallback = monthDay === "02-28" && current.daysInMonth === 28;
      const selected = task.recurrenceConfig.yearDates;
      if (selected === undefined || selected.length === 0) {
        const anchor = `${String(start.month).padStart(2, "0")}-${String(start.day).padStart(2, "0")}`;
        return monthDay === anchor || anchor === "02-29" && leapFallback;
      }
      return selected.includes(monthDay) || leapFallback && selected.includes("02-29");
    }
  }
}

export function nextTaskOccurrenceDate(
  task: TaskScheduleInput,
  fromDate: string,
  inclusive = true,
): string | null {
  if (task.recurrenceConfig.calendar === "lunar" && (task.recurrenceType === "monthly" || task.recurrenceType === "yearly")) {
    return nextLunarTaskOccurrenceDate(task, fromDate, inclusive);
  }
  let cursor = Temporal.PlainDate.from(fromDate);
  if (!inclusive) cursor = cursor.add({ days: 1 });
  const start = Temporal.PlainDate.from(task.startDate);
  if (Temporal.PlainDate.compare(cursor, start) < 0) cursor = start;
  const end = task.endDate ? Temporal.PlainDate.from(task.endDate) : null;
  // 逐日判断让所有 recurrence 共享完全相同的 start/end 和月末语义；十年上限只防御损坏数据。
  for (let checked = 0; checked < 3_660; checked += 1) {
    if (end && Temporal.PlainDate.compare(cursor, end) > 0) return null;
    const value = cursor.toString();
    if (isTaskOccurrenceOnDate(task, value)) return value;
    if (task.recurrenceType === "none" && Temporal.PlainDate.compare(cursor, start) >= 0) return null;
    cursor = cursor.add({ days: 1 });
  }
  return null;
}

export function taskScheduleOccurrence(task: TaskScheduleInput, occurrenceDate: string): TaskScheduleOccurrence {
  const cacheKey = JSON.stringify([task.timezone, occurrenceDate, task.reminderTime]);
  let scheduledInstantUtc = taskScheduleInstants.get(cacheKey);
  if (scheduledInstantUtc === undefined) {
    const date = Temporal.PlainDate.from(occurrenceDate);
    const time = Temporal.PlainTime.from(task.reminderTime);
    const instant = Temporal.ZonedDateTime.from({
      timeZone: task.timezone,
      year: date.year,
      month: date.month,
      day: date.day,
      hour: time.hour,
      minute: time.minute,
    }).toInstant();
    scheduledInstantUtc = instant.toString({ smallestUnit: "second" });
    if (taskScheduleInstants.size >= 256) taskScheduleInstants.clear();
    taskScheduleInstants.set(cacheKey, scheduledInstantUtc);
  }
  return {
    occurrenceDate,
    scheduledLocalTime: task.reminderTime,
    timeZone: task.timezone,
    scheduledInstantUtc,
  };
}

export function getTaskReminderDecision(
  task: TaskScheduleInput,
  now: Date,
  windowMinutes = 2,
): TaskReminderDecision | null {
  const occurrenceDate = taskLocalDate(now, task.timezone);
  if (!isTaskOccurrenceOnDate(task, occurrenceDate)) return null;
  const first = taskScheduleOccurrence(task, occurrenceDate);
  const firstInstant = Date.parse(first.scheduledInstantUtc);
  const nowInstant = now.getTime();
  const elapsedMinutes = Math.floor((nowInstant - firstInstant) / 60_000);
  if (elapsedMinutes < 0) return null;
  const repeatIndex = task.repeatReminderEnabled
    ? Math.floor(elapsedMinutes / task.repeatReminderIntervalMinutes)
    : 0;
  if (!task.repeatReminderEnabled && elapsedMinutes > Math.max(0, windowMinutes)) return null;
  const candidate = firstInstant + repeatIndex * task.repeatReminderIntervalMinutes * 60_000;
  // 重复提醒只属于 occurrence 的本地自然日；跨过午夜后不能继续催办前一天任务。
  const candidateDate = taskLocalDate(new Date(candidate), task.timezone);
  if (candidateDate !== occurrenceDate) return null;
  const deltaMinutes = Math.floor((nowInstant - candidate) / 60_000);
  if (deltaMinutes < 0 || deltaMinutes > Math.max(0, windowMinutes)) return null;
  return {
    ...first,
    scheduledInstantUtc: new Date(candidate).toISOString().replace(".000Z", "Z"),
    due: true,
    repeatIndex,
  };
}
