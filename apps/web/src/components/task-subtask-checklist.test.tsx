import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { apiTaskSchema } from "@renewlet/shared/schemas/tasks";
import { TaskSubtaskChecklist } from "./task-subtask-checklist";

const mocks = vi.hoisted(() => ({ setCompleted: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/hooks/use-tasks", () => ({
  useTaskSubtaskCompletions: () => ({
    data: [
      { taskId: "parent", subtaskId: "a", occurrenceDate: "2026-09-27" },
      { taskId: "parent", subtaskId: "b", occurrenceDate: "2026-09-28" },
    ], isPending: false, isError: false,
  }),
  useSetTaskSubtaskCompleted: () => ({ mutateAsync: mocks.setCompleted, isPending: false }),
}));

it("shows progress for the selected date and toggles the selected child", async () => {
  const task = apiTaskSchema.parse({
    id: "parent", title: "Check-in", subtasks: [{ id: "a", title: "Card A" }, { id: "b", title: "Card B" }],
    enabled: true, showInCalendar: true, timezone: "Asia/Shanghai", reminderTime: "09:00", recurrenceType: "daily",
    recurrenceConfig: { weekdays: [] }, repeatReminderEnabled: false, repeatReminderIntervalMinutes: 30,
    startDate: "2026-09-27", endDate: null, createdAt: "2026-09-27T00:00:00Z", updatedAt: "2026-09-27T00:00:00Z",
  });
  render(<TaskSubtaskChecklist task={task} occurrenceDate="2026-09-27" disabled={false} defaultOpen />);
  expect(screen.getByText("子任务 1/2")).toBeInTheDocument();
  expect(screen.getByRole("checkbox", { name: "Card A" })).toBeChecked();
  expect(screen.getByRole("checkbox", { name: "Card B" })).not.toBeChecked();
  fireEvent.click(screen.getByRole("checkbox", { name: "Card B" }));
  await waitFor(() => expect(mocks.setCompleted).toHaveBeenCalledWith({ id: "parent", subtaskId: "b", occurrenceDate: "2026-09-27", completed: true }));
});
