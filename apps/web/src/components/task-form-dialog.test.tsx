import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ApiTaskCompletion, ApiTaskOccurrence, TaskCreateBody } from "@renewlet/shared/schemas/tasks";
import { TaskFormDialog } from "./task-form-dialog";

const mocks = vi.hoisted(() => ({
  complete: vi.fn(),
  completions: [] as ApiTaskCompletion[],
  notice: vi.fn(),
}));
vi.mock("@/components/ui/sonner", () => ({ toast: { info: mocks.notice, error: vi.fn() } }));
vi.mock("@/hooks/use-settings", () => ({ useSettings: () => ({ data: { timezone: "Asia/Shanghai" } }) }));
vi.mock("@/hooks/use-zoned-today", () => ({ useZonedToday: () => "2026-09-27" }));
vi.mock("@/hooks/use-tasks", () => ({
  useTaskCompletions: () => ({ data: mocks.completions, isPending: false, isError: false }),
  useSetTaskCompleted: () => ({ mutateAsync: mocks.complete, isPending: false }),
}));

const task: ApiTaskOccurrence = {
  subtasks: [],
  id: "task-1", title: "Future report", enabled: true, showInCalendar: false,
  timezone: "Asia/Shanghai", reminderTime: "09:00", recurrenceType: "weekly",
  recurrenceConfig: { weekdays: [] }, repeatReminderEnabled: false,
  repeatReminderIntervalMinutes: 30, startDate: "2026-09-27", endDate: null,
  nextOccurrenceDate: "2026-09-27", occurrenceDate: "2026-10-04",
  completed: false, completedAt: null, createdAt: "2026-09-27T00:00:00Z", updatedAt: "2026-09-27T00:00:00Z",
};

describe("TaskFormDialog", () => {
  beforeEach(() => {
    mocks.complete.mockReset().mockResolvedValue(undefined);
    mocks.notice.mockReset();
    mocks.completions = [];
  });

  it("explains the last-day fallback when monthly repetition starts on the 31st", () => {
    const monthlyTask: ApiTaskOccurrence = {
      ...task, startDate: "2026-01-31", occurrenceDate: "2026-01-31", recurrenceType: "none", nextOccurrenceDate: null,
    };
    render(<TaskFormDialog open onOpenChange={vi.fn()} task={monthlyTask} submitting={false} onSubmit={vi.fn()} />);
    fireEvent.change(screen.getByLabelText("重复"), { target: { value: "monthly" } });
    const notice = "所选日期在短月不存在时，会在当月最后一天提醒（例如 31 日在 2 月为 28 日或 29 日）。";
    expect(mocks.notice).toHaveBeenCalledWith(notice);
    expect(screen.getByRole("status")).toHaveTextContent(notice);
  });

  it("defaults to calendar visibility and saves the switch using the shared date/time pickers", async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    render(<TaskFormDialog open onOpenChange={vi.fn()} task={null} submitting={false} onSubmit={onSubmit} />);
    expect(screen.getByRole("switch", { name: "展示在日历中" })).toBeChecked();
    expect(document.getElementById("task-start-date")?.tagName).toBe("BUTTON");
    expect(document.getElementById("task-end-date")?.tagName).toBe("BUTTON");
    fireEvent.change(screen.getByLabelText("标题"), { target: { value: "New task" } });
    fireEvent.click(screen.getByRole("button", { name: "提醒时间 09:00" }));
    expect(onSubmit).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /18:00/ }));
    fireEvent.click(screen.getByRole("switch", { name: "展示在日历中" }));
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({
      showInCalendar: false, reminderTime: "18:00", startDate: "2026-09-27",
    })));
  });

  it("creates named subtasks under one parent task", async () => {
    const onSubmit = vi.fn<(body: TaskCreateBody) => Promise<void>>().mockResolvedValue(undefined);
    render(<TaskFormDialog open onOpenChange={vi.fn()} task={null} submitting={false} onSubmit={onSubmit} />);
    fireEvent.change(screen.getByLabelText("标题"), { target: { value: "Mobile check-in" } });
    fireEvent.click(screen.getByRole("button", { name: "添加子任务" }));
    expect(screen.getByPlaceholderText("子任务名称")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("子任务 1"), { target: { value: "Test card A" } });
    fireEvent.click(screen.getByRole("button", { name: "添加子任务" }));
    fireEvent.change(screen.getByLabelText("子任务 2"), { target: { value: "Test card B" } });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({
      subtasks: [expect.objectContaining({ title: "Test card A" }), expect.objectContaining({ title: "Test card B" })],
    })));
    expect(onSubmit.mock.calls[0]?.[0].subtasks[0]?.id).not.toBe(onSubmit.mock.calls[0]?.[0].subtasks[1]?.id);
  });

  it("completes the opened future occurrence without submitting edited task fields", async () => {
    const onSubmit = vi.fn();
    render(<TaskFormDialog open onOpenChange={vi.fn()} task={task} submitting={false} onSubmit={onSubmit} />);
    expect(screen.getByRole("switch", { name: "展示在日历中" })).not.toBeChecked();
    fireEvent.click(screen.getByRole("checkbox", { name: "标记完成" }));
    await waitFor(() => expect(mocks.complete).toHaveBeenCalledWith({ id: "task-1", occurrenceDate: "2026-10-04", completed: true }));
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("allows cancelling an early completion", async () => {
    mocks.completions = [{ id: "done-1", taskId: task.id, title: task.title, occurrenceDate: task.occurrenceDate,
      completedAt: "2026-09-27T00:00:00Z", createdAt: "2026-09-27T00:00:00Z" }];
    render(<TaskFormDialog open onOpenChange={vi.fn()} task={task} submitting={false} onSubmit={vi.fn()} />);
    expect(screen.getByRole("checkbox", { name: "标记完成" })).toBeChecked();
    fireEvent.click(screen.getByRole("checkbox", { name: "标记完成" }));
    await waitFor(() => expect(mocks.complete).toHaveBeenCalledWith({ id: task.id, occurrenceDate: task.occurrenceDate, completed: false }));
  });

  it("allows completing a past occurrence from the editor", async () => {
    const pastTask = { ...task, startDate: "2026-09-20", occurrenceDate: "2026-09-20" };
    render(<TaskFormDialog open onOpenChange={vi.fn()} task={pastTask} submitting={false} onSubmit={vi.fn()} />);
    expect(screen.getByRole("checkbox", { name: "标记完成" })).toBeEnabled();
    fireEvent.click(screen.getByRole("checkbox", { name: "标记完成" }));
    await waitFor(() => expect(mocks.complete).toHaveBeenCalledWith({ id: task.id, occurrenceDate: "2026-09-20", completed: true }));
  });

  it("does not enable completion for a date outside the recurrence schedule", () => {
    render(<TaskFormDialog open onOpenChange={vi.fn()} task={{ ...task, occurrenceDate: "2026-10-05" }} submitting={false} onSubmit={vi.fn()} />);
    expect(screen.getByRole("checkbox", { name: "标记完成" })).toBeDisabled();
  });
});
