import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ApiTaskOccurrence, ApiTaskSubtaskCompletion, TaskCreateBody } from "@renewlet/shared/schemas/tasks";
import { taskService } from "@/services/task-service";

const taskQueryKeys = {
  all: ["tasks"] as const,
  list: ["tasks", "list"] as const,
  today: ["tasks", "today"] as const,
  completions: ["tasks", "completions"] as const,
  subtaskCompletions: ["tasks", "subtask-completions"] as const,
};

export function useTasks() {
  return useQuery({ queryKey: taskQueryKeys.list, queryFn: ({ signal }) => taskService.list(signal) });
}

export function useTodayTasks() {
  return useQuery({
    queryKey: taskQueryKeys.today,
    queryFn: ({ signal }) => taskService.today(signal),
    // Quarter-hour boundaries cover local midnight across task timezones, including
    // an empty list whose first occurrence starts tomorrow. Focus also refetches.
    refetchInterval: () => 900_000 - Date.now() % 900_000 + 50,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
  });
}

export function useTaskCompletions() {
  return useQuery({ queryKey: taskQueryKeys.completions, queryFn: ({ signal }) => taskService.completions(signal) });
}

export function useTaskSubtaskCompletions() {
  return useQuery({ queryKey: taskQueryKeys.subtaskCompletions, queryFn: ({ signal }) => taskService.subtaskCompletions(signal) });
}

export function useSetTaskSubtaskCompleted() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: taskQueryKeys.subtaskCompletions,
    mutationFn: ({ id, subtaskId, occurrenceDate, completed }: { id: string; subtaskId: string; occurrenceDate: string; completed: boolean }) =>
      taskService.setSubtaskCompleted(id, subtaskId, occurrenceDate, completed),
    onMutate: async ({ id, subtaskId, occurrenceDate, completed }) => {
      await queryClient.cancelQueries({ queryKey: taskQueryKeys.subtaskCompletions });
      const matches = (item: ApiTaskSubtaskCompletion) =>
        item.taskId === id && item.subtaskId === subtaskId && item.occurrenceDate === occurrenceDate;
      const previous = queryClient.getQueryData<ApiTaskSubtaskCompletion[]>(taskQueryKeys.subtaskCompletions)?.find(matches);
      const now = new Date().toISOString();
      queryClient.setQueryData<ApiTaskSubtaskCompletion[]>(taskQueryKeys.subtaskCompletions, (current = []) => {
        const remaining = current.filter((item) => !matches(item));
        return completed ? [...remaining, {
          id: crypto.randomUUID(), taskId: id, subtaskId, occurrenceDate, completedAt: now, createdAt: now,
        }] : remaining;
      });
      return { previous, matches };
    },
    onError: (_error, _variables, context) => {
      if (!context) return;
      queryClient.setQueryData<ApiTaskSubtaskCompletion[]>(taskQueryKeys.subtaskCompletions, (current = []) => {
        const remaining = current.filter((item) => !context.matches(item));
        return context.previous ? [...remaining, context.previous] : remaining;
      });
    },
    onSettled: () => {
      if (queryClient.isMutating({ mutationKey: taskQueryKeys.subtaskCompletions }) === 1) {
        invalidateTasks(queryClient);
      }
    },
  });
}

function invalidateTasks(queryClient: ReturnType<typeof useQueryClient>): void {
  void queryClient.invalidateQueries({ queryKey: taskQueryKeys.all });
}

export function useCreateTask() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: TaskCreateBody) => taskService.create(body),
    onSuccess: () => invalidateTasks(queryClient),
  });
}

export function useUpdateTask() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: TaskCreateBody }) => taskService.update(id, body),
    onSuccess: () => invalidateTasks(queryClient),
  });
}

export function useDeleteTask() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => taskService.delete(id),
    onSuccess: () => invalidateTasks(queryClient),
  });
}

export function useSetTaskCompleted() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, occurrenceDate, completed }: { id: string; occurrenceDate: string; completed: boolean }) => {
      if (completed) {
        await taskService.complete(id, occurrenceDate);
      } else {
        await taskService.uncomplete(id, occurrenceDate);
      }
    },
    onMutate: async ({ id, occurrenceDate, completed }) => {
      await queryClient.cancelQueries({ queryKey: taskQueryKeys.today });
      const previous = queryClient.getQueryData<ApiTaskOccurrence[]>(taskQueryKeys.today);
      queryClient.setQueryData<ApiTaskOccurrence[]>(taskQueryKeys.today, (current = []) => current.map((task) =>
        task.id === id && task.occurrenceDate === occurrenceDate
          ? { ...task, completed, completedAt: completed ? new Date().toISOString() : null }
          : task));
      return { previous };
    },
    onError: (_error, _variables, context) => {
      if (context?.previous) queryClient.setQueryData(taskQueryKeys.today, context.previous);
    },
    onSettled: () => invalidateTasks(queryClient),
  });
}
