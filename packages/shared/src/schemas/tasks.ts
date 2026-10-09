import { z } from "zod";
import { apiSuccessResponseSchema } from "./api";
import { okResponseSchema } from "./common";
import { isValidDateOnly, isValidLocalTime, isValidTimeZone } from "../runtime";

export const TASK_RECURRENCE_TYPES = ["none", "daily", "weekdays", "weekly", "monthly", "yearly", "custom-weekly"] as const;
export const TASK_REPEAT_REMINDER_MIN_MINUTES = 1;
export const TASK_REPEAT_REMINDER_MAX_MINUTES = 1_440;

const dateOnlySchema = z.string().refine(isValidDateOnly, "Invalid date");
const localTimeSchema = z.string().refine(isValidLocalTime, "Invalid local time");
const yearDateSchema = z.string().regex(/^\d{2}L?-\d{2}$/);
const recurrenceConfigSchema = z.object({
  calendar: z.literal("lunar").optional(),
  missingDatePolicy: z.enum(["skip", "nearest"]).optional(),
  weekdays: z.array(z.number().int().min(1).max(7)).max(7).refine((values) => new Set(values).size === values.length),
  monthDays: z.array(z.number().int().min(1).max(31)).max(31).refine((values) => new Set(values).size === values.length).optional(),
  yearDates: z.array(yearDateSchema).max(366).refine((values) => new Set(values).size === values.length).optional(),
}).strict().superRefine((config, context) => {
  const maxDay = config.calendar === "lunar" ? 30 : 31;
  if (config.monthDays?.some((day) => day > maxDay)) {
    context.addIssue({ code: "custom", message: "Invalid month day", path: ["monthDays"] });
  }
  for (const value of config.yearDates ?? []) {
    const [month, day] = value.split("-");
    const valid = config.calendar === "lunar"
      ? Number.parseInt(month!, 10) >= 1 && Number.parseInt(month!, 10) <= 12 && Number(day) >= 1 && Number(day) <= 30
      : isValidDateOnly(`2000-${value}`);
    if (!valid) context.addIssue({ code: "custom", message: "Invalid month/day", path: ["yearDates"] });
  }
});

export const taskSubtaskSchema = z.object({
  id: z.string().min(1).max(256),
  title: z.string().trim().min(1).max(160),
}).strict();
const taskSubtasksSchema = z.array(taskSubtaskSchema)
  .refine((items) => new Set(items.map((item) => item.id)).size === items.length, "Duplicate subtask id");

const taskWriteShape = {
  title: z.string().trim().min(1).max(160),
  notes: z.string().max(5_000).nullable().optional(),
  enabled: z.boolean(),
  showInCalendar: z.boolean(),
  subtasks: taskSubtasksSchema,
  reminderTime: localTimeSchema,
  recurrenceType: z.enum(TASK_RECURRENCE_TYPES),
  recurrenceConfig: recurrenceConfigSchema,
  repeatReminderEnabled: z.boolean(),
  repeatReminderIntervalMinutes: z.number().int().min(TASK_REPEAT_REMINDER_MIN_MINUTES).max(TASK_REPEAT_REMINDER_MAX_MINUTES),
  startDate: dateOnlySchema,
  endDate: dateOnlySchema.nullable(),
} satisfies z.ZodRawShape;

function taskDatesAreValid(value: { startDate?: string | undefined; endDate?: string | null | undefined }): boolean {
  return !value.startDate || !value.endDate || value.endDate >= value.startDate;
}

function taskRecurrenceConfigIsValid(value: {
  recurrenceType?: TaskRecurrenceType | undefined;
  recurrenceConfig?: z.infer<typeof recurrenceConfigSchema> | undefined;
}): boolean {
  const config = value.recurrenceConfig;
  if (value.recurrenceType === "custom-weekly" && !config?.weekdays.length) return false;
  if (config?.calendar !== "lunar") return true;
  if (value.recurrenceType !== "monthly" && value.recurrenceType !== "yearly") return false;
  if (config.missingDatePolicy !== undefined) return true;
  if (value.recurrenceType === "monthly" && config.monthDays?.length) return !config.monthDays.includes(30);
  if (value.recurrenceType === "yearly" && config.yearDates?.length) {
    return !config.yearDates.some((date) => date.endsWith("-30") || date.includes("L"));
  }
  // 农历任务保存明确的月日；没有月日的直接 API 请求必须提供缺失日期策略。
  return false;
}

export const taskCreateBodySchema = z.object({ ...taskWriteShape, showInCalendar: z.boolean().default(true), subtasks: taskSubtasksSchema.default([]) }).strict()
  .refine(taskDatesAreValid, { path: ["endDate"], message: "End date must not be before start date" })
  .refine(taskRecurrenceConfigIsValid, { path: ["recurrenceConfig"], message: "Invalid recurrence or missing date policy" });

export const taskUpdateBodySchema = z.object(taskWriteShape).strict().partial()
  .refine((value) => Object.keys(value).length > 0, "Empty payload")
  .refine(taskDatesAreValid, { path: ["endDate"], message: "End date must not be before start date" })
  .refine((value) => value.recurrenceType !== "custom-weekly" || value.recurrenceConfig === undefined || value.recurrenceConfig.weekdays.length > 0, {
    path: ["recurrenceConfig", "weekdays"],
    message: "Select at least one weekday",
  });

export const apiTaskSchema = z.object({
  id: z.string(),
  title: z.string(),
  notes: z.string().optional(),
  enabled: z.boolean(),
  showInCalendar: z.boolean(),
  subtasks: taskSubtasksSchema,
  timezone: z.string().min(1),
  reminderTime: localTimeSchema,
  recurrenceType: z.enum(TASK_RECURRENCE_TYPES),
  recurrenceConfig: recurrenceConfigSchema,
  repeatReminderEnabled: z.boolean(),
  repeatReminderIntervalMinutes: z.number().int().min(TASK_REPEAT_REMINDER_MIN_MINUTES).max(TASK_REPEAT_REMINDER_MAX_MINUTES),
  startDate: dateOnlySchema,
  endDate: dateOnlySchema.nullable(),
  nextOccurrenceDate: dateOnlySchema.nullable().optional(),
  workdayCalendar: z.record(dateOnlySchema, z.boolean()).optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
}).strict();

export const apiTaskOccurrenceSchema = apiTaskSchema.extend({
  occurrenceDate: dateOnlySchema,
  completed: z.boolean(),
  completedAt: z.string().nullable(),
}).strict();

export const apiTaskCompletionSchema = z.object({
  id: z.string(),
  taskId: z.string(),
  title: z.string(),
  occurrenceDate: dateOnlySchema,
  completedAt: z.string(),
  createdAt: z.string(),
}).strict();

export const apiTaskSubtaskCompletionSchema = apiTaskCompletionSchema.omit({ title: true }).extend({
  subtaskId: z.string().min(1).max(256),
}).strict();

const backupTaskSchema = apiTaskSchema.extend({
  subtasks: taskSubtasksSchema.default([]),
  showInCalendar: z.boolean().default(true),
  id: z.string().min(1).max(256),
  title: taskWriteShape.title,
  notes: z.string().max(5_000).optional(),
  timezone: z.string().max(128).refine(isValidTimeZone, "Invalid timezone"),
  createdAt: z.iso.datetime({ offset: true }),
  updatedAt: z.iso.datetime({ offset: true }),
}).refine(taskDatesAreValid, "Invalid task dates")
  .refine(taskRecurrenceConfigIsValid, "Invalid task recurrence");

/** Optional in legacy exports; when present, task definitions and completion arrays form one recoverable snapshot. */
export const taskBackupSchema = z.object({
  tasks: z.array(backupTaskSchema),
  subtaskCompletions: z.array(apiTaskSubtaskCompletionSchema.extend({
    completedAt: z.iso.datetime({ offset: true }),
    createdAt: z.iso.datetime({ offset: true }),
  })).default([]),
  completions: z.array(apiTaskCompletionSchema.extend({
    completedAt: z.iso.datetime({ offset: true }),
    createdAt: z.iso.datetime({ offset: true }),
  })),
}).strict().superRefine((backup, context) => {
  const ids = new Set<string>();
  for (const task of backup.tasks) {
    if (ids.has(task.id)) context.addIssue({ code: "custom", message: "Duplicate task id" });
    ids.add(task.id);
  }
  const subtaskIds = new Map(backup.tasks.map((task) => [task.id, new Set(task.subtasks.map((item) => item.id))]));
  const subtaskOccurrences = new Set<string>();
  for (const completion of backup.subtaskCompletions) {
    const key = JSON.stringify([completion.taskId, completion.subtaskId, completion.occurrenceDate]);
    if (!subtaskIds.get(completion.taskId)?.has(completion.subtaskId) || subtaskOccurrences.has(key)) {
      context.addIssue({ code: "custom", message: "Invalid subtask completion reference" });
    }
    subtaskOccurrences.add(key);
  }
  const occurrences = new Set<string>();
  for (const completion of backup.completions) {
    const key = JSON.stringify([completion.taskId, completion.occurrenceDate]);
    if (!ids.has(completion.taskId) || occurrences.has(key)) {
      context.addIssue({ code: "custom", message: "Invalid task completion reference" });
    }
    occurrences.add(key);
  }
});
export type TaskBackup = z.infer<typeof taskBackupSchema>;

export const taskPayloadSchema = z.object({ task: apiTaskSchema }).strict();
export const tasksPayloadSchema = z.object({ tasks: z.array(apiTaskSchema) }).strict();
export const taskOccurrencesPayloadSchema = z.object({ tasks: z.array(apiTaskOccurrenceSchema) }).strict();
export const taskCompletionsPayloadSchema = z.object({ completions: z.array(apiTaskCompletionSchema) }).strict();
export const taskCompletionPayloadSchema = z.object({ completion: apiTaskCompletionSchema }).strict();

export const taskSubtaskCompletionsPayloadSchema = z.object({ completions: z.array(apiTaskSubtaskCompletionSchema) }).strict();
export const taskSubtaskCompletionsResponseSchema = apiSuccessResponseSchema(taskSubtaskCompletionsPayloadSchema);

export const taskResponseSchema = apiSuccessResponseSchema(taskPayloadSchema);
export const tasksResponseSchema = apiSuccessResponseSchema(tasksPayloadSchema);
export const taskOccurrencesResponseSchema = apiSuccessResponseSchema(taskOccurrencesPayloadSchema);
export const taskCompletionsResponseSchema = apiSuccessResponseSchema(taskCompletionsPayloadSchema);
export const taskCompletionResponseSchema = apiSuccessResponseSchema(taskCompletionPayloadSchema);
export const taskDeleteResponseSchema = okResponseSchema;

export type TaskSubtask = z.infer<typeof taskSubtaskSchema>;
export type ApiTaskSubtaskCompletion = z.infer<typeof apiTaskSubtaskCompletionSchema>;
export type TaskRecurrenceType = typeof TASK_RECURRENCE_TYPES[number];
export type TaskCreateBody = z.infer<typeof taskCreateBodySchema>;
export type TaskUpdateBody = z.infer<typeof taskUpdateBodySchema>;
export type ApiTask = z.infer<typeof apiTaskSchema>;
export type ApiTaskOccurrence = z.infer<typeof apiTaskOccurrenceSchema>;
export type ApiTaskCompletion = z.infer<typeof apiTaskCompletionSchema>;
