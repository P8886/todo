import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { apiTaskSchema, type ApiTask, type ApiTaskCompletion, type ApiTaskOccurrence } from "@renewlet/shared/schemas/tasks";
import { isTaskOccurrenceOnDate } from "@renewlet/shared/tasks";
import TasksPage from "./tasks";

const mocks = vi.hoisted(() => ({
  list: vi.fn(), today: vi.fn(), completions: vi.fn(), complete: vi.fn(), uncomplete: vi.fn(),
  success: vi.fn<(message: string, options?: { duration?: number; action?: { label: string; onClick: () => void } }) => void>(), error: vi.fn(),
}));
vi.mock("@/components/header", () => ({ Header: () => null }));
vi.mock("@/components/task-form-dialog", () => ({ TaskFormDialog: () => null }));
vi.mock("@/components/route-progress", () => ({ useRouteReady: () => {} }));
vi.mock("@/hooks/use-settings", () => ({
  useSettings: () => ({ data: { timezone: "Asia/Shanghai" }, isPending: false, error: null }),
}));
vi.mock("@/hooks/use-zoned-today", () => ({ useZonedToday: () => "2026-10-29" }));
vi.mock("@/components/ui/sonner", () => ({ toast: { success: mocks.success, error: mocks.error } }));
vi.mock("@/services/task-service", () => ({
  taskService: {
    list: mocks.list, today: mocks.today, completions: mocks.completions,
    complete: mocks.complete, uncomplete: mocks.uncomplete,
  },
}));

let tasks: ApiTask[];
let completions: ApiTaskCompletion[];
let client: QueryClient;

function task(id: string, startDate: string, extra: Partial<ApiTask> = {}): ApiTask {
  return apiTaskSchema.parse({
    id, title: id, enabled: true, showInCalendar: true, subtasks: [], timezone: "Asia/Shanghai",
    reminderTime: "09:00", recurrenceType: "none", recurrenceConfig: { weekdays: [] },
    repeatReminderEnabled: false, repeatReminderIntervalMinutes: 30, startDate, endDate: null,
    createdAt: "2026-10-01T00:00:00Z", updatedAt: "2026-10-01T00:00:00Z", ...extra,
  });
}

function completion(item: ApiTask, occurrenceDate: string): ApiTaskCompletion {
  return {
    id: item.id + ":" + occurrenceDate, taskId: item.id, title: item.title, occurrenceDate,
    completedAt: "2026-10-29T02:00:00Z", createdAt: "2026-10-29T02:00:00Z",
  };
}

function renderTasks() {
  client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  return render(<TasksPage />, { wrapper });
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-29T02:00:00Z"));
  tasks = [task("历史待办", "2026-10-28"), task("今日待办", "2026-10-29")];
  completions = [];
  mocks.list.mockReset().mockImplementation(() => Promise.resolve(structuredClone(tasks)));
  mocks.completions.mockReset().mockImplementation(() => Promise.resolve(structuredClone(completions)));
  mocks.today.mockReset().mockImplementation(() => Promise.resolve(tasks
    .filter((item) => item.enabled && isTaskOccurrenceOnDate(item, "2026-10-29"))
    .map((item): ApiTaskOccurrence => {
      const done = completions.find((entry) => entry.taskId === item.id && entry.occurrenceDate === "2026-10-29");
      return { ...item, occurrenceDate: "2026-10-29", completed: done !== undefined, completedAt: done?.completedAt ?? null };
    })));
  mocks.complete.mockReset().mockImplementation((id: string, date: string) => {
    const item = tasks.find((entry) => entry.id === id);
    if (!item) throw new Error("Unknown task");
    const done = completion(item, date);
    completions.push(done);
    return Promise.resolve(done);
  });
  mocks.uncomplete.mockReset().mockImplementation((id: string, date: string) => {
    completions = completions.filter((entry) => entry.taskId !== id || entry.occurrenceDate !== date);
    return Promise.resolve();
  });
});

afterEach(() => { client?.clear(); });

it("defaults to previous incomplete occurrences and preserves a manually selected today view", async () => {
  tasks.push(task("每日待办", "2026-10-27", { recurrenceType: "daily" }));
  renderTasks();
  const previous = await screen.findByRole("button", { name: /此前未完成\s*3/ });
  await waitFor(() => expect(previous).toHaveAttribute("aria-pressed", "true"));
  expect(screen.getByRole("heading", { name: "历史待办" })).toBeInTheDocument();
  expect(screen.queryByRole("heading", { name: "今日待办" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "今天" }));
  expect(await screen.findByRole("heading", { name: "今日待办" })).toBeInTheDocument();
  await act(async () => { await client.invalidateQueries({ queryKey: ["tasks"] }); });
  expect(screen.getByRole("button", { name: "今天" })).toHaveAttribute("aria-pressed", "true");
});

it("keeps the previous tab hidden until completion history has loaded", async () => {
  completions = [completion(tasks[0]!, "2026-10-28")];
  let release!: (value: ApiTaskCompletion[]) => void;
  mocks.completions.mockImplementation(() => new Promise<ApiTaskCompletion[]>((resolve) => { release = resolve; }));
  renderTasks();
  await waitFor(() => expect(mocks.completions).toHaveBeenCalled());
  expect(screen.queryByRole("button", { name: /此前未完成/ })).not.toBeInTheDocument();
  await act(async () => { release(structuredClone(completions)); });
  await screen.findByRole("heading", { name: "今日待办" });
  expect(screen.queryByRole("button", { name: /此前未完成/ })).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "今天" })).toHaveAttribute("aria-pressed", "true");
});

it("excludes disabled, completed, and non-occurring historical dates", async () => {
  tasks = [
    task("已完成", "2026-10-28"),
    task("已停用", "2026-10-27", { enabled: false }),
    task("未来待办", "2026-10-30"),
    task("下周一次", "2026-10-26", { recurrenceType: "weekly" }),
  ];
  completions = [completion(tasks[0]!, "2026-10-28"), completion(tasks[3]!, "2026-10-26")];
  renderTasks();
  await waitFor(() => expect(mocks.completions).toHaveBeenCalled());
  await waitFor(() => expect(screen.getByText("今天没有未完成待办")).toBeInTheDocument());
  expect(screen.queryByRole("button", { name: /此前未完成/ })).not.toBeInTheDocument();
});

it("removes a completed row immediately and offers a three-second undo action", async () => {
  renderTasks();
  await screen.findByRole("button", { name: /此前未完成\s*1/ });
  const article = screen.getByRole("heading", { name: "历史待办" }).closest("article");
  if (!article) throw new Error("Missing task card");
  fireEvent.click(within(article).getByRole("checkbox"));
  await waitFor(() => expect(mocks.complete).toHaveBeenCalledWith("历史待办", "2026-10-28"));
  await waitFor(() => expect(screen.queryByRole("button", { name: /此前未完成/ })).not.toBeInTheDocument());
  expect(mocks.success.mock.calls[0]?.[0]).toBe("已完成「历史待办」");
  expect(mocks.success.mock.calls[0]?.[1]?.duration).toBe(3000);
  expect(mocks.success.mock.calls[0]?.[1]?.action?.label).toBe("撤销");
  expect(screen.getByRole("button", { name: "今天" })).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByRole("heading", { name: "今日待办" })).toBeInTheDocument();
});

it("restores a completed occurrence through the toast undo action", async () => {
  renderTasks();
  await screen.findByRole("button", { name: /此前未完成\s*1/ });
  const article = screen.getByRole("heading", { name: "历史待办" }).closest("article");
  if (!article) throw new Error("Missing task card");
  fireEvent.click(within(article).getByRole("checkbox"));
  await waitFor(() => expect(mocks.success).toHaveBeenCalled());
  const action = mocks.success.mock.calls[0]?.[1]?.action;
  if (!action) throw new Error("Missing undo action");
  await act(async () => { action.onClick(); });
  await waitFor(() => expect(mocks.uncomplete).toHaveBeenCalledWith("历史待办", "2026-10-28"));
  const previous = await screen.findByRole("button", { name: /此前未完成\s*1/ });
  fireEvent.click(previous);
  const restored = screen.getByRole("heading", { name: "历史待办" }).closest("article");
  if (!restored) throw new Error("Missing restored card");
  expect(within(restored).getByRole("checkbox")).not.toBeChecked();
});

it("shows late completions under their completion date and restores without a checkbox", async () => {
  completions = [completion(tasks[0]!, "2026-10-28")];
  renderTasks();
  await screen.findByRole("heading", { name: "今日待办" });
  fireEvent.click(screen.getByRole("button", { name: "完成记录" }));
  await screen.findByRole("heading", { name: "历史待办" });
  expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "恢复待办" }));
  await waitFor(() => expect(mocks.uncomplete).toHaveBeenCalledWith("历史待办", "2026-10-28"));
  await waitFor(() => expect(screen.queryByRole("heading", { name: "历史待办" })).not.toBeInTheDocument());
  fireEvent.click(screen.getByRole("button", { name: "待办" }));
  expect(await screen.findByRole("button", { name: /此前未完成\s*1/ })).toBeInTheDocument();
});

it("restores an unchecked historical row when completion fails", async () => {
  mocks.complete.mockRejectedValueOnce(new Error("Save failed"));
  renderTasks();
  await screen.findByRole("button", { name: /此前未完成\s*1/ });
  const article = screen.getByRole("heading", { name: "历史待办" }).closest("article");
  if (!article) throw new Error("Missing task card");
  fireEvent.click(within(article).getByRole("checkbox"));
  await waitFor(() => expect(mocks.error).toHaveBeenCalledWith("完成状态更新失败"));
  const previous = await screen.findByRole("button", { name: /此前未完成\s*1/ });
  fireEvent.click(previous);
  const restored = screen.getByRole("heading", { name: "历史待办" }).closest("article");
  if (!restored) throw new Error("Missing failed task card");
  expect(within(restored).getByRole("checkbox")).not.toBeChecked();
});

it("keeps all as task management with one card per task and includes completed tasks", async () => {
  tasks.push(task("每日待办", "2026-10-27", { recurrenceType: "daily" }));
  completions = [completion(tasks[0]!, "2026-10-28")];
  renderTasks();
  await screen.findByRole("button", { name: /此前未完成\s*2/ });
  fireEvent.click(screen.getByRole("button", { name: "全部" }));
  expect(screen.getAllByRole("heading", { level: 3 })).toHaveLength(3);
  expect(screen.getByRole("heading", { name: "历史待办" })).toBeInTheDocument();
  expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  expect(screen.getAllByRole("button", { name: "编辑" })).toHaveLength(3);
  expect(screen.getAllByRole("button", { name: "删除" })).toHaveLength(3);
});

it.each(["待办", "完成记录"])("renders occurrence details in batches in the %s view", async (view) => {
  const repeated = task("每日重复事项", "2026-09-25", { recurrenceType: "daily" });
  tasks = [repeated];
  if (view === "完成记录") {
    completions = Array.from({ length: 34 }, (_, index) =>
      completion(repeated, new Date(Date.UTC(2026, 8, 25 + index)).toISOString().slice(0, 10)));
  }
  renderTasks();
  await screen.findByRole("button", { name: "添加待办" });
  if (view === "完成记录") fireEvent.click(screen.getByRole("button", { name: view }));
  const summaryTitle = await screen.findByText(repeated.title);
  const group = summaryTitle.closest("details");
  if (!group) throw new Error("Missing occurrence group");
  expect(group.querySelectorAll("article")).toHaveLength(0);
  fireEvent.click(summaryTitle);
  await waitFor(() => expect(group.querySelectorAll("article")).toHaveLength(30));
  fireEvent.click(within(group).getByRole("button", { name: "加载更多" }));
  expect(group.querySelectorAll("article")).toHaveLength(34);
  expect(within(group).queryByRole("button", { name: "加载更多" })).not.toBeInTheDocument();
  fireEvent.click(summaryTitle);
  await waitFor(() => expect(group.querySelectorAll("article")).toHaveLength(0));
});
