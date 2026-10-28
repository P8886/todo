import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ApiTaskCompletion, ApiTaskOccurrence, TaskCreateBody } from "@renewlet/shared/schemas/tasks";
import { TaskFormDialog } from "./task-form-dialog";

const mocks = vi.hoisted(() => ({
  complete: vi.fn(),
  completions: [] as ApiTaskCompletion[],
  notice: vi.fn(),
  showLunarCalendar: false,
}));
vi.mock("@/components/ui/sonner", () => ({ toast: { info: mocks.notice, error: vi.fn() } }));
vi.mock("@/hooks/use-settings", () => ({ useSettings: () => ({ data: { timezone: "Asia/Shanghai", showLunarCalendar: mocks.showLunarCalendar } }) }));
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
    mocks.showLunarCalendar = false;
  });

  it("keeps the lunar switch off by default and hides it when lunar display is disabled", () => {
    const view = render(<TaskFormDialog open onOpenChange={vi.fn()} task={null} submitting={false} onSubmit={vi.fn()} />);
    fireEvent.change(screen.getByRole("combobox", { name: "重复周期" }), { target: { value: "monthly" } });
    expect(screen.queryByRole("switch", { name: "农历" })).not.toBeInTheDocument();
    mocks.showLunarCalendar = true;
    view.rerender(<TaskFormDialog open onOpenChange={vi.fn()} task={null} submitting={false} onSubmit={vi.fn()} />);
    expect(screen.getByRole("switch", { name: "农历" })).not.toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: "选择日期" }));
    expect(screen.getByRole("button", { name: "31 日" })).toBeInTheDocument();
  });

  it("asks for and saves a monthly missing-date policy, then restores it in the editor", async () => {
    mocks.showLunarCalendar = true;
    const onSubmit = vi.fn<(body: TaskCreateBody) => Promise<void>>().mockResolvedValue(undefined);
    const view = render(<TaskFormDialog open onOpenChange={vi.fn()} task={null} submitting={false} onSubmit={onSubmit} />);
    fireEvent.change(screen.getByLabelText("标题"), { target: { value: "Lunar month end" } });
    fireEvent.change(screen.getByRole("combobox", { name: "重复周期" }), { target: { value: "monthly" } });
    fireEvent.click(screen.getByRole("switch", { name: "农历" }));
    fireEvent.click(screen.getByRole("button", { name: "选择日期" }));
    expect(screen.queryByRole("button", { name: "31 日" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "三十" }));
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    expect(screen.getByText("遇到不存在的农历日期")).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /^改到最近日期/ }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({
      recurrenceConfig: { weekdays: [], calendar: "lunar", monthDays: [30], missingDatePolicy: "nearest" },
    })));
    const body = onSubmit.mock.calls[0]![0];
    view.rerender(<TaskFormDialog open onOpenChange={vi.fn()} task={{ ...task, ...body, notes: undefined }} submitting={false} onSubmit={onSubmit} />);
    expect(screen.getByRole("switch", { name: "农历" })).toBeChecked();
    expect(screen.getByRole("button", { name: "三十" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("日期不存在时：改到最近日期")).toBeInTheDocument();
  });

  it("uses the lunar month picker and preserves a selected leap-month rule", async () => {
    mocks.showLunarCalendar = true;
    const onSubmit = vi.fn<(body: TaskCreateBody) => Promise<void>>().mockResolvedValue(undefined);
    render(<TaskFormDialog open onOpenChange={vi.fn()} task={null} submitting={false} onSubmit={onSubmit} />);
    fireEvent.change(screen.getByLabelText("标题"), { target: { value: "Leap birthday" } });
    fireEvent.change(screen.getByRole("combobox", { name: "重复周期" }), { target: { value: "yearly" } });
    fireEvent.click(screen.getByRole("switch", { name: "农历" }));
    fireEvent.click(screen.getByRole("button", { name: "选择日期" }));
    fireEvent.click(screen.getByRole("button", { name: "月份" }));
    fireEvent.click(screen.getByRole("button", { name: "闰六月", exact: true }));
    fireEvent.click(screen.getByRole("button", { name: "闰六月 初一", exact: true }));
    expect(screen.getByRole("button", { name: "移除 闰六月 初一" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    fireEvent.click(screen.getByRole("button", { name: /^跳过本次/ }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({
      recurrenceConfig: { weekdays: [], calendar: "lunar", yearDates: ["06L-01"], missingDatePolicy: "skip" },
    })));
  });

  it("explains the last-day fallback when monthly repetition starts on the 31st", () => {
    const monthlyTask: ApiTaskOccurrence = {
      ...task, startDate: "2026-01-31", occurrenceDate: "2026-01-31", recurrenceType: "none", nextOccurrenceDate: null,
    };
    render(<TaskFormDialog open onOpenChange={vi.fn()} task={monthlyTask} submitting={false} onSubmit={vi.fn()} />);
    fireEvent.change(screen.getByRole("combobox", { name: "重复周期" }), { target: { value: "monthly" } });
    const notice = "所选日期在短月不存在时，会在当月最后一天提醒（例如 31 日在 2 月为 28 日或 29 日）。";
    expect(mocks.notice).toHaveBeenCalledWith(notice);
    expect(screen.getByRole("status")).toHaveTextContent(notice);
  });

  it("saves separate weekdays under weekly repetition", async () => {
    const onSubmit = vi.fn<(body: TaskCreateBody) => Promise<void>>().mockResolvedValue(undefined);
    render(<TaskFormDialog open onOpenChange={vi.fn()} task={null} submitting={false} onSubmit={onSubmit} />);
    fireEvent.change(screen.getByLabelText("标题"), { target: { value: "Weekly check-in" } });
    fireEvent.change(screen.getByRole("combobox", { name: "重复周期" }), { target: { value: "weekly" } });
    fireEvent.click(screen.getByRole("button", { name: "选择日期" }));
    fireEvent.click(screen.getByRole("button", { name: "周二" }));
    fireEvent.click(screen.getByRole("button", { name: "周四" }));
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({
      recurrenceType: "weekly", recurrenceConfig: { weekdays: [2, 4] },
    })));
  });

  it("saves nonconsecutive monthly reminder days and restores them in the editor", async () => {
    const onSubmit = vi.fn<(body: TaskCreateBody) => Promise<void>>().mockResolvedValue(undefined);
    const monthlyTask = { ...task, recurrenceType: "monthly" as const, startDate: "2026-09-01",
      recurrenceConfig: { weekdays: [], monthDays: [1, 5, 15] } };
    render(<TaskFormDialog open onOpenChange={vi.fn()} task={monthlyTask} submitting={false} onSubmit={onSubmit} />);
    expect(screen.queryByRole("button", { name: "5 日" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "选择日期" }));
    for (const day of [1, 5, 15]) expect(screen.getByRole("button", { name: `${day} 日` })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: "5 日" }));
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({
      recurrenceType: "monthly", recurrenceConfig: { weekdays: [], monthDays: [1, 15] },
    })));
  });

  it("saves separate month-day dates for yearly repetition", async () => {
    const onSubmit = vi.fn<(body: TaskCreateBody) => Promise<void>>().mockResolvedValue(undefined);
    render(<TaskFormDialog open onOpenChange={vi.fn()} task={null} submitting={false} onSubmit={onSubmit} />);
    fireEvent.change(screen.getByLabelText("标题"), { target: { value: "Yearly check-in" } });
    fireEvent.change(screen.getByRole("combobox", { name: "重复周期" }), { target: { value: "yearly" } });
    fireEvent.click(screen.getByRole("button", { name: "选择日期" }));
    fireEvent.click(screen.getByRole("button", { name: "月份" }));
    fireEvent.click(screen.getByRole("button", { name: "2 月", exact: true }));
    fireEvent.click(screen.getByRole("button", { name: "2月29日", exact: true }));
    expect(screen.getByRole("button", { name: "移除 2月29日" })).toBeInTheDocument();
    expect(mocks.notice).toHaveBeenCalledWith("所选 2 月 29 日在非闰年不存在时，会在 2 月 28 日提醒。");
    fireEvent.click(screen.getByRole("button", { name: "月份" }));
    fireEvent.click(screen.getByRole("button", { name: "12 月", exact: true }));
    fireEvent.click(screen.getByRole("button", { name: "12月31日", exact: true }));
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({
      recurrenceType: "yearly", recurrenceConfig: { weekdays: [], yearDates: ["02-29", "12-31"] },
    })));
  });

  it("keeps selections when collapsed and restores the start-date rule when cleared", async () => {
    const onSubmit = vi.fn<(body: TaskCreateBody) => Promise<void>>().mockResolvedValue(undefined);
    render(<TaskFormDialog open onOpenChange={vi.fn()} task={null} submitting={false} onSubmit={onSubmit} />);
    fireEvent.change(screen.getByLabelText("标题"), { target: { value: "Monthly routine" } });
    fireEvent.change(screen.getByRole("combobox", { name: "重复周期" }), { target: { value: "monthly" } });
    expect(screen.getByText("每月 27 日")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "选择日期" }));
    fireEvent.click(screen.getByRole("button", { name: "1 日", exact: true }));
    fireEvent.click(screen.getByRole("button", { name: "15 日", exact: true }));
    expect(screen.getByText("每月 1、15 日")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "收起选择" }));
    expect(screen.queryByRole("button", { name: "1 日", exact: true })).not.toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "选择日期" }));
    expect(screen.getByRole("button", { name: "15 日", exact: true })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: "清空已选" }));
    expect(screen.getByText("每月 27 日")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({
      recurrenceType: "monthly", recurrenceConfig: { weekdays: [], monthDays: [] },
    })));
  });

  it("edits dates across months without losing the other stored yearly dates", async () => {
    const onSubmit = vi.fn<(body: TaskCreateBody) => Promise<void>>().mockResolvedValue(undefined);
    const yearlyTask = { ...task, recurrenceType: "yearly" as const,
      recurrenceConfig: { weekdays: [], yearDates: ["02-29", "12-31"] } };
    render(<TaskFormDialog open onOpenChange={vi.fn()} task={yearlyTask} submitting={false} onSubmit={onSubmit} />);
    fireEvent.click(screen.getByRole("button", { name: "选择日期" }));
    fireEvent.click(screen.getByRole("button", { name: "移除 2月29日" }));
    fireEvent.click(screen.getByRole("button", { name: "月份" }));
    fireEvent.click(screen.getByRole("button", { name: "5 月", exact: true }));
    fireEvent.click(screen.getByRole("button", { name: "5月1日", exact: true }));
    fireEvent.click(screen.getByRole("button", { name: "下个月" }));
    expect(screen.getByRole("button", { name: "月份" })).toHaveTextContent("6 月");
    fireEvent.click(screen.getByRole("button", { name: "上个月" }));
    expect(screen.getByRole("button", { name: "5月1日", exact: true })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "移除 12月31日" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({
      recurrenceType: "yearly", recurrenceConfig: { weekdays: [], yearDates: ["05-01", "12-31"] },
    })));
  });

  it("defaults to calendar visibility and saves the switch using the shared date/time pickers", async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    render(<TaskFormDialog open onOpenChange={vi.fn()} task={null} submitting={false} onSubmit={onSubmit} />);
    expect(screen.getByRole("switch", { name: "展示在日历中" })).toBeChecked();
    expect(document.getElementById("task-start-date")?.tagName).toBe("BUTTON");
    expect(document.getElementById("task-end-date")).toBeNull();
    fireEvent.change(screen.getByLabelText("标题"), { target: { value: "New task" } });
    fireEvent.click(screen.getByRole("button", { name: "提醒时间 09:00" }));
    expect(onSubmit).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /18:00/ }));
    fireEvent.click(screen.getByRole("switch", { name: "展示在日历中" }));
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({
      showInCalendar: false, reminderTime: "18:00", startDate: "2026-09-27",
      endDate: null,
    })));
  });

  it("shows a reminder date for one-time tasks and requires a date only when cutoff is enabled", async () => {
    const onSubmit = vi.fn<(body: TaskCreateBody) => Promise<void>>().mockResolvedValue(undefined);
    render(<TaskFormDialog open onOpenChange={vi.fn()} task={null} submitting={false} onSubmit={onSubmit} />);
    expect(screen.getByText("提醒日期", { exact: true })).toBeInTheDocument();
    expect(screen.queryByRole("switch", { name: "设置提醒截止日期" })).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("标题"), { target: { value: "Daily reminder" } });
    fireEvent.change(screen.getByRole("combobox", { name: "重复周期" }), { target: { value: "daily" } });
    expect(screen.getByText("提醒起始日期", { exact: true })).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: "设置提醒截止日期" })).not.toBeChecked();
    expect(document.getElementById("task-end-date")).toBeNull();
    fireEvent.click(screen.getByRole("switch", { name: "设置提醒截止日期" }));
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    expect(screen.getByRole("alert")).toHaveTextContent("请选择提醒截止日期，或关闭此选项。");
    expect(document.getElementById("task-end-date")).toHaveFocus();
    expect(onSubmit).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("switch", { name: "设置提醒截止日期" }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ recurrenceType: "daily", endDate: null })));
  });

  it("restores an existing cutoff and keeps its draft when the option is toggled off and on", async () => {
    const onSubmit = vi.fn<(body: TaskCreateBody) => Promise<void>>().mockResolvedValue(undefined);
    render(<TaskFormDialog open onOpenChange={vi.fn()} task={{ ...task, endDate: "2026-10-10" }} submitting={false} onSubmit={onSubmit} />);
    expect(screen.getByRole("switch", { name: "设置提醒截止日期" })).toBeChecked();
    const originalDate = document.getElementById("task-end-date")!.textContent;
    fireEvent.click(screen.getByRole("switch", { name: "设置提醒截止日期" }));
    expect(document.getElementById("task-end-date")).toBeNull();
    fireEvent.click(screen.getByRole("switch", { name: "设置提醒截止日期" }));
    expect(document.getElementById("task-end-date")).toHaveTextContent(originalDate!);
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(onSubmit).toHaveBeenLastCalledWith(expect.objectContaining({ endDate: "2026-10-10" })));
    fireEvent.click(screen.getByRole("switch", { name: "设置提醒截止日期" }));
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(onSubmit).toHaveBeenLastCalledWith(expect.objectContaining({ endDate: null })));
  });

  it("omits the hidden cutoff for a one-time reminder while retaining it if the user switches back", async () => {
    const onSubmit = vi.fn<(body: TaskCreateBody) => Promise<void>>().mockResolvedValue(undefined);
    render(<TaskFormDialog open onOpenChange={vi.fn()} task={{ ...task, endDate: "2026-10-10" }} submitting={false} onSubmit={onSubmit} />);
    fireEvent.change(screen.getByRole("combobox", { name: "重复周期" }), { target: { value: "none" } });
    expect(screen.queryByRole("switch", { name: "设置提醒截止日期" })).not.toBeInTheDocument();
    expect(document.getElementById("task-end-date")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(onSubmit).toHaveBeenLastCalledWith(expect.objectContaining({ recurrenceType: "none", endDate: null })));
    fireEvent.change(screen.getByRole("combobox", { name: "重复周期" }), { target: { value: "weekly" } });
    expect(screen.getByRole("switch", { name: "设置提醒截止日期" })).toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(onSubmit).toHaveBeenLastCalledWith(expect.objectContaining({ recurrenceType: "weekly", endDate: "2026-10-10" })));
  });

  it("lets the reminder interval be cleared and retyped without a leading zero", async () => {
    const onSubmit = vi.fn<(body: TaskCreateBody) => Promise<void>>().mockResolvedValue(undefined);
    render(<TaskFormDialog open onOpenChange={vi.fn()} task={null} submitting={false} onSubmit={onSubmit} />);
    fireEvent.change(screen.getByLabelText("标题"), { target: { value: "Interval check" } });
    fireEvent.click(screen.getByRole("switch", { name: "未完成重复提醒" }));
    const interval = screen.getByRole("spinbutton", { name: "提醒间隔（分钟）" });
    expect(interval).toHaveValue(30);
    fireEvent.change(interval, { target: { value: "0" } });
    fireEvent.change(interval, { target: { value: "" } });
    expect(interval).toHaveValue(null);
    expect(interval).toBeInvalid();
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    expect(onSubmit).not.toHaveBeenCalled();
    fireEvent.change(interval, { target: { value: "0111" } });
    expect(interval).toHaveValue(111);
    expect(interval).toHaveProperty("value", "111");
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(onSubmit).toHaveBeenLastCalledWith(expect.objectContaining({
      repeatReminderEnabled: true, repeatReminderIntervalMinutes: 111,
    })));
    fireEvent.change(interval, { target: { value: "" } });
    fireEvent.click(screen.getByRole("switch", { name: "未完成重复提醒" }));
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(onSubmit).toHaveBeenLastCalledWith(expect.objectContaining({
      repeatReminderEnabled: false, repeatReminderIntervalMinutes: 30,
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
