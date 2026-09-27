import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TaskCreateBody } from "@renewlet/shared/schemas/tasks";
import { taskService } from "./task-service";

const mocks = vi.hoisted(() => ({
  apiFetch: vi.fn(),
  getCurrentUserId: vi.fn(() => "user-1"),
}));

vi.mock("@/lib/api-client", () => ({ apiFetch: mocks.apiFetch }));
vi.mock("@/lib/pocketbase", () => ({ getCurrentUserId: mocks.getCurrentUserId }));

const body: TaskCreateBody = {
  title: "Submit report",
  notes: null,
  enabled: true,
  showInCalendar: true,
  subtasks: [],
  reminderTime: "18:00",
  recurrenceType: "daily",
  recurrenceConfig: { weekdays: [] },
  repeatReminderEnabled: true,
  repeatReminderIntervalMinutes: 30,
  startDate: "2026-09-17",
  endDate: null,
};

function apiCall(index: number): [string, unknown, RequestInit | undefined] {
  return mocks.apiFetch.mock.calls[index] as unknown as [string, unknown, RequestInit | undefined];
}

describe("taskService", () => {
  beforeEach(() => {
    mocks.apiFetch.mockReset();
    mocks.getCurrentUserId.mockReturnValue("user-1");
  });

  it("uses the shared product API for task definitions and occurrences", async () => {
    mocks.apiFetch
      .mockResolvedValueOnce({ tasks: [] })
      .mockResolvedValueOnce({ tasks: [] })
      .mockResolvedValueOnce({ completions: [] });
    await taskService.list();
    await taskService.today();
    await taskService.completions();
    expect([apiCall(0)[0], apiCall(1)[0], apiCall(2)[0]]).toEqual([
      "/api/app/tasks",
      "/api/app/tasks/today",
      "/api/app/tasks/completions",
    ]);
  });

  it("sends only declared task fields when creating and updating", async () => {
    const task = {
      id: "task-1",
      ...body,
      notes: undefined,
      timezone: "Asia/Shanghai",
      createdAt: "2026-09-17T00:00:00Z",
      updatedAt: "2026-09-17T00:00:00Z",
    };
    mocks.apiFetch.mockResolvedValue({ task });
    await taskService.create(body);
    await taskService.update("task-1", body);
    expect(JSON.parse(String(apiCall(0)[2]?.body))).toEqual(body);
    expect(JSON.parse(String(apiCall(1)[2]?.body))).toEqual(body);
    expect(apiCall(1)[0]).toBe("/api/app/tasks/task-1");
  });

  it("uses occurrence-scoped completion routes", async () => {
    mocks.apiFetch.mockResolvedValueOnce({ completion: {
      id: "done-1",
      taskId: "task-1",
      title: "Submit report",
      occurrenceDate: "2026-09-17",
      completedAt: "2026-09-17T10:12:00Z",
      createdAt: "2026-09-17T10:12:00Z",
    } }).mockResolvedValueOnce({});
    await taskService.complete("task-1", "2026-09-17");
    await taskService.uncomplete("task-1", "2026-09-17");
    expect(apiCall(0)[0]).toBe("/api/app/tasks/task-1/completions/2026-09-17");
    expect(apiCall(0)[2]).toMatchObject({ method: "PUT" });
    expect(apiCall(1)[2]).toMatchObject({ method: "DELETE" });
  });
});
