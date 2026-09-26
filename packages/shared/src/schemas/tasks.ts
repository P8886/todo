import { z } from "zod";
import { apiSuccessResponseSchema } from "./api";
import { okResponseSchema } from "./common";
import { isValidDateOnly, isValidLocalTime } from "../runtime";

export const TASK_RECURRENCE_TYPES = ["none", "daily", "weekdays", "weekly", "monthly", "custom-weekly"] as const;
export const TASK_REPEAT_REMINDER_MIN_MINUTES = 1;
export const TASK_REPEAT_REMINDER_MAX_MINUTES = 1_440;

const dateOnlySchema = z.string().refine(isValidDateOnly, "Invalid date");
const localTimeSchema = z.string().refine(isValidLocalTime, "Invalid local time");
const recurrenceConfigSchema = z.object({
  weekdays: z.array(z.number().int().min(1).max(7)).max(7).refine((values) => new Set(values).size === values.length),
}).strict();

const taskWriteShape = {
  title: z.string().trim().min(1).max(160),
  notes: z.string().max(5_000).nullable().optional(),
  enabled: z.boolean(),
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
  recurrenceConfig?: { weekdays: number[] } | undefined;
}): boolean {
  return value.recurrenceType !== "custom-weekly" || Boolean(value.recurrenceConfig?.weekdays.length);
}

export const taskCreateBodySchema = z.object(taskWriteShape).strict()
  .refine(taskDatesAreValid, { path: ["endDate"], message: "End date must not be before start date" })
  .refine(taskRecurrenceConfigIsValid, { path: ["recurrenceConfig", "weekdays"], message: "Select at least one weekday" });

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
  timezone: z.string().min(1),
  reminderTime: localTimeSchema,
  recurrenceType: z.enum(TASK_RECURRENCE_TYPES),
  recurrenceConfig: recurrenceConfigSchema,
  repeatReminderEnabled: z.boolean(),
  repeatReminderIntervalMinutes: z.number().int().min(TASK_REPEAT_REMINDER_MIN_MINUTES).max(TASK_REPEAT_REMINDER_MAX_MINUTES),
  startDate: dateOnlySchema,
  endDate: dateOnlySchema.nullable(),
  nextOccurrenceDate: dateOnlySchema.nullable().optional(),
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

export const taskPayloadSchema = z.object({ task: apiTaskSchema }).strict();
export const tasksPayloadSchema = z.object({ tasks: z.array(apiTaskSchema) }).strict();
export const taskOccurrencesPayloadSchema = z.object({ tasks: z.array(apiTaskOccurrenceSchema) }).strict();
export const taskCompletionsPayloadSchema = z.object({ completions: z.array(apiTaskCompletionSchema) }).strict();
export const taskCompletionPayloadSchema = z.object({ completion: apiTaskCompletionSchema }).strict();

export const taskResponseSchema = apiSuccessResponseSchema(taskPayloadSchema);
export const tasksResponseSchema = apiSuccessResponseSchema(tasksPayloadSchema);
export const taskOccurrencesResponseSchema = apiSuccessResponseSchema(taskOccurrencesPayloadSchema);
export const taskCompletionsResponseSchema = apiSuccessResponseSchema(taskCompletionsPayloadSchema);
export const taskCompletionResponseSchema = apiSuccessResponseSchema(taskCompletionPayloadSchema);
export const taskDeleteResponseSchema = okResponseSchema;

export type TaskRecurrenceType = typeof TASK_RECURRENCE_TYPES[number];
export type TaskCreateBody = z.infer<typeof taskCreateBodySchema>;
export type TaskUpdateBody = z.infer<typeof taskUpdateBodySchema>;
export type ApiTask = z.infer<typeof apiTaskSchema>;
export type ApiTaskOccurrence = z.infer<typeof apiTaskOccurrenceSchema>;
export type ApiTaskCompletion = z.infer<typeof apiTaskCompletionSchema>;
