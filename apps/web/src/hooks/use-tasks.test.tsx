import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { apiTaskSchema, type ApiTaskCompletion, type ApiTaskOccurrence } from "@renewlet/shared/schemas/tasks";
import { useSetTaskCompleted, useSetTaskSubtaskCompleted, useTodayTasks } from "./use-tasks";

const mocks = vi.hoisted(() => ({ today: vi.fn(), setSubtaskCompleted: vi.fn(), complete: vi.fn(), uncomplete: vi.fn() }));
vi.mock("@/services/task-service", () => ({ taskService: { today: mocks.today, setSubtaskCompleted: mocks.setSubtaskCompleted, complete: mocks.complete, uncomplete: mocks.uncomplete } }));
afterEach(() => { cleanup(); vi.useRealTimers(); });

it.each(["2026-09-26T15:59:59.900Z", "2026-09-26T18:14:59.900Z"])(
  "refreshes an empty today list across local midnight at %s", async (instant) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(instant));
    mocks.today.mockReset().mockResolvedValue([]);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
    renderHook(() => useTodayTasks(), { wrapper });
    await act(async () => { await vi.advanceTimersByTimeAsync(10); });
    expect(mocks.today).toHaveBeenCalledTimes(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });
    expect(mocks.today).toHaveBeenCalledTimes(2);
    client.clear();
  },
);

const todayKey = ["tasks", "today"];
const completionsKey = ["tasks", "completions"];
const subtaskKey = ["tasks", "subtask-completions"];
const completionInvalidations = [todayKey, completionsKey, subtaskKey].map((queryKey) => [{ queryKey }]);
const completion = {
  id: "done-a", taskId: "parent", subtaskId: "a", occurrenceDate: "2026-09-30",
  completedAt: "2026-09-30T00:00:00Z", createdAt: "2026-09-30T00:00:00Z",
};

it.each([true, false])("updates subtask completion immediately and restores it on failure (completed=%s)", async (completed) => {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  const otherDate = { ...completion, id: "other-date", occurrenceDate: "2026-09-29" };
  const initial = completed ? [otherDate] : [otherDate, completion];
  client.setQueryData(subtaskKey, initial);
  const invalidate = vi.spyOn(client, "invalidateQueries");
  let rejectSave!: (error: Error) => void;
  mocks.setSubtaskCompleted.mockReturnValueOnce(new Promise<void>((_resolve, reject) => { rejectSave = reject; }));
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  const { result } = renderHook(() => useSetTaskSubtaskCompleted(), { wrapper });
  let pending!: Promise<unknown>;
  await act(async () => {
    pending = result.current.mutateAsync({ id: "parent", subtaskId: "a", occurrenceDate: "2026-09-30", completed }).catch((error: unknown) => error);
  });
  const optimistic = client.getQueryData<typeof initial>(subtaskKey)!;
  expect(optimistic.some((item) => item.occurrenceDate === "2026-09-30")).toBe(completed);
  expect(optimistic).toContainEqual(otherDate);
  expect(invalidate).not.toHaveBeenCalled();
  await act(async () => { rejectSave(new Error("Save failed")); await pending; });
  expect(client.getQueryData(subtaskKey)).toEqual(initial);
  await waitFor(() => expect(invalidate.mock.calls).toEqual(completionInvalidations));
  client.clear();
});

const parentTask = apiTaskSchema.parse({
  id: "parent", title: "Parent", enabled: true, showInCalendar: true, subtasks: [], timezone: "Asia/Shanghai",
  reminderTime: "09:00", recurrenceType: "daily", recurrenceConfig: { weekdays: [] },
  repeatReminderEnabled: false, repeatReminderIntervalMinutes: 30, startDate: "2026-09-28", endDate: null,
  createdAt: "2026-09-28T00:00:00Z", updatedAt: "2026-09-28T00:00:00Z",
});
const taskCompletion: ApiTaskCompletion = {
  id: "done-parent", taskId: "parent", title: "Parent", occurrenceDate: "2026-09-30",
  completedAt: "2026-09-30T00:00:00Z", createdAt: "2026-09-30T00:00:00Z",
};

it.each([true, false])("updates both task views immediately and rolls back a failed save (completed=%s)", async (completed) => {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  const occurrence: ApiTaskOccurrence = {
    ...parentTask, occurrenceDate: "2026-09-30", completed: !completed,
    completedAt: completed ? null : taskCompletion.completedAt,
  };
  const otherDate = { ...taskCompletion, id: "old-date", occurrenceDate: "2026-09-29" };
  const initial = completed ? [otherDate] : [otherDate, taskCompletion];
  client.setQueryData(["tasks", "list"], [parentTask]);
  client.setQueryData(todayKey, [occurrence]);
  client.setQueryData(completionsKey, initial);
  const invalidate = vi.spyOn(client, "invalidateQueries");
  let rejectSave!: (error: Error) => void;
  const save = new Promise<void>((_resolve, reject) => { rejectSave = reject; });
  if (completed) mocks.complete.mockReturnValueOnce(save);
  else mocks.uncomplete.mockReturnValueOnce(save);
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  const { result } = renderHook(() => useSetTaskCompleted(), { wrapper });
  let pending!: Promise<unknown>;
  await act(async () => {
    pending = result.current.mutateAsync({ id: "parent", occurrenceDate: "2026-09-30", completed }).catch((error: unknown) => error);
  });
  await waitFor(() => expect(client.getQueryData<ApiTaskOccurrence[]>(todayKey)?.[0]?.completed).toBe(completed));
  const optimistic = client.getQueryData<ApiTaskCompletion[]>(completionsKey);
  expect(optimistic?.some((item) => item.occurrenceDate === "2026-09-30")).toBe(completed);
  expect(optimistic).toContainEqual(otherDate);
  await act(async () => { rejectSave(new Error("Save failed")); await pending; });
  expect(client.getQueryData(todayKey)).toEqual([occurrence]);
  expect(client.getQueryData(completionsKey)).toEqual(initial);
  await waitFor(() => expect(invalidate.mock.calls).toEqual(completionInvalidations));
  client.clear();
});

it("preserves another occurrence when a historical completion fails", async () => {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  client.setQueryData(["tasks", "list"], [parentTask]);
  client.setQueryData(todayKey, [{ ...parentTask, occurrenceDate: "2026-09-30", completed: false, completedAt: null }]);
  client.setQueryData(completionsKey, []);
  const invalidate = vi.spyOn(client, "invalidateQueries");
  let rejectOld!: (error: Error) => void;
  let resolveToday!: () => void;
  mocks.complete
    .mockReturnValueOnce(new Promise<void>((_resolve, reject) => { rejectOld = reject; }))
    .mockReturnValueOnce(new Promise<void>((resolve) => { resolveToday = resolve; }));
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  const { result } = renderHook(() => useSetTaskCompleted(), { wrapper });
  let old!: Promise<unknown>;
  let current!: Promise<void>;
  await act(async () => {
    old = result.current.mutateAsync({ id: "parent", occurrenceDate: "2026-09-29", completed: true }).catch((error: unknown) => error);
    current = result.current.mutateAsync({ id: "parent", occurrenceDate: "2026-09-30", completed: true });
  });
  await waitFor(() => expect(client.getQueryData<unknown[]>(completionsKey)).toHaveLength(2));
  await act(async () => { rejectOld(new Error("Save failed")); await old; });
  expect(client.getQueryData(completionsKey)).toEqual([expect.objectContaining({ taskId: "parent", occurrenceDate: "2026-09-30" })]);
  expect(client.getQueryData<ApiTaskOccurrence[]>(todayKey)?.[0]?.completed).toBe(true);
  expect(invalidate).not.toHaveBeenCalled();
  await act(async () => { resolveToday(); await current; });
  await waitFor(() => expect(invalidate.mock.calls).toEqual(completionInvalidations));
  client.clear();
});

it("preserves another pending subtask when one save fails and refetches after the last save", async () => {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  client.setQueryData(subtaskKey, []);
  const invalidate = vi.spyOn(client, "invalidateQueries");
  let rejectFirst!: (error: Error) => void;
  let resolveSecond!: () => void;
  mocks.setSubtaskCompleted
    .mockReturnValueOnce(new Promise<void>((_resolve, reject) => { rejectFirst = reject; }))
    .mockReturnValueOnce(new Promise<void>((resolve) => { resolveSecond = resolve; }));
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  const { result } = renderHook(() => useSetTaskSubtaskCompleted(), { wrapper });
  let first!: Promise<unknown>;
  let second!: Promise<void>;
  await act(async () => {
    first = result.current.mutateAsync({ id: "parent", subtaskId: "a", occurrenceDate: "2026-09-30", completed: true }).catch((error: unknown) => error);
    second = result.current.mutateAsync({ id: "other-parent", subtaskId: "b", occurrenceDate: "2026-09-30", completed: true });
  });
  await waitFor(() => expect(client.getQueryData<unknown[]>(subtaskKey)).toHaveLength(2));
  await act(async () => { rejectFirst(new Error("Save failed")); await first; });
  expect(client.getQueryData(subtaskKey)).toEqual([expect.objectContaining({ taskId: "other-parent", subtaskId: "b" })]);
  expect(invalidate).not.toHaveBeenCalled();
  await act(async () => { resolveSecond(); await second; });
  await waitFor(() => expect(invalidate.mock.calls).toEqual(completionInvalidations));
  client.clear();
});

it("refreshes completion queries once when a parent and a subtask save settle together", async () => {
  const client = new QueryClient();
  client.setQueryData(["tasks", "list"], [parentTask]);
  const invalidate = vi.spyOn(client, "invalidateQueries");
  let finish!: () => void;
  const saved = new Promise<void>((resolve) => { finish = resolve; });
  mocks.complete.mockReturnValueOnce(saved.then(() => taskCompletion));
  mocks.setSubtaskCompleted.mockReturnValueOnce(saved);
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  const { result } = renderHook(() => ({
    parent: useSetTaskCompleted(),
    subtask: useSetTaskSubtaskCompleted(),
  }), { wrapper });
  let parent!: Promise<void>;
  let subtask!: Promise<void>;
  await act(async () => {
    parent = result.current.parent.mutateAsync({ id: "parent", occurrenceDate: "2026-09-30", completed: true });
    subtask = result.current.subtask.mutateAsync({ id: "other-parent", subtaskId: "a", occurrenceDate: "2026-09-30", completed: true });
  });
  expect(invalidate).not.toHaveBeenCalled();
  await act(async () => { finish(); await Promise.all([parent, subtask]); });
  await waitFor(() => expect(invalidate.mock.calls).toEqual(completionInvalidations));
  client.clear();
});
