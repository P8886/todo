import { apiFetch } from "@/lib/api-client";
import { getCurrentUserId } from "@/lib/pocketbase";
import {
  taskCompletionResponseSchema,
  taskSubtaskCompletionsResponseSchema,
  taskCompletionsResponseSchema,
  taskDeleteResponseSchema,
  taskOccurrencesResponseSchema,
  taskResponseSchema,
  tasksResponseSchema,
  type ApiTask,
  type ApiTaskSubtaskCompletion,
  type ApiTaskCompletion,
  type ApiTaskOccurrence,
  type TaskCreateBody,
} from "@renewlet/shared/schemas/tasks";

function signalInit(signal?: AbortSignal): RequestInit | undefined {
  return signal ? { signal } : undefined;
}

export const taskService = {
  async list(signal?: AbortSignal): Promise<ApiTask[]> {
    if (!getCurrentUserId()) return [];
    const data = await apiFetch("/api/app/tasks", tasksResponseSchema, signalInit(signal));
    return data.tasks;
  },

  async today(signal?: AbortSignal): Promise<ApiTaskOccurrence[]> {
    if (!getCurrentUserId()) return [];
    const data = await apiFetch("/api/app/tasks/today", taskOccurrencesResponseSchema, signalInit(signal));
    return data.tasks;
  },

  async completions(signal?: AbortSignal): Promise<ApiTaskCompletion[]> {
    if (!getCurrentUserId()) return [];
    const data = await apiFetch("/api/app/tasks/completions", taskCompletionsResponseSchema, signalInit(signal));
    return data.completions;
  },

  async subtaskCompletions(signal?: AbortSignal): Promise<ApiTaskSubtaskCompletion[]> {
    if (!getCurrentUserId()) return [];
    const data = await apiFetch("/api/app/tasks/subtask-completions", taskSubtaskCompletionsResponseSchema, signalInit(signal));
    return data.completions;
  },

  async setSubtaskCompleted(id: string, subtaskId: string, occurrenceDate: string, completed: boolean): Promise<void> {
    await apiFetch(`/api/app/tasks/${id}/subtasks/${encodeURIComponent(subtaskId)}/completions/${occurrenceDate}`, taskDeleteResponseSchema, {
      method: completed ? "PUT" : "DELETE",
    });
  },

  async create(body: TaskCreateBody): Promise<ApiTask> {
    const data = await apiFetch("/api/app/tasks", taskResponseSchema, {
      method: "POST",
      body: JSON.stringify(body),
    });
    return data.task;
  },

  async update(id: string, body: TaskCreateBody): Promise<ApiTask> {
    const data = await apiFetch(`/api/app/tasks/${id}`, taskResponseSchema, {
      method: "PATCH",
      body: JSON.stringify(body),
    });
    return data.task;
  },

  async delete(id: string): Promise<void> {
    await apiFetch(`/api/app/tasks/${id}`, taskDeleteResponseSchema, { method: "DELETE" });
  },

  async complete(id: string, occurrenceDate: string): Promise<ApiTaskCompletion> {
    const data = await apiFetch(
      `/api/app/tasks/${id}/completions/${occurrenceDate}`,
      taskCompletionResponseSchema,
      { method: "PUT" },
    );
    return data.completion;
  },

  async uncomplete(id: string, occurrenceDate: string): Promise<void> {
    await apiFetch(`/api/app/tasks/${id}/completions/${occurrenceDate}`, taskDeleteResponseSchema, {
      method: "DELETE",
    });
  },
};
