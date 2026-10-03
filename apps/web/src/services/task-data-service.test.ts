import { describe, expect, it, vi } from "vitest";
import { Blob as NodeBlob, File as NodeFile } from "node:buffer";
import JSZip from "jszip";
import { DEFAULT_SETTINGS } from "@/types/subscription";
import { readTaskData, exportTaskData } from "./task-data-service";

const mocks = vi.hoisted(() => ({ download: vi.fn(), list: vi.fn(), completions: vi.fn(), subtaskCompletions: vi.fn() }));
vi.mock("@/shared/browser/download-file", () => ({ downloadFile: mocks.download }));
vi.mock("./task-service", () => ({ taskService: { list: mocks.list, completions: mocks.completions, subtaskCompletions: mocks.subtaskCompletions } }));
vi.stubGlobal("Blob", NodeBlob);
vi.stubGlobal("File", NodeFile);

const task = {
  id: "fictional-task", title: "测试待办", enabled: true, showInCalendar: true,
  subtasks: [{ id: "fictional-subtask", title: "测试步骤" }], timezone: "Asia/Shanghai", reminderTime: "09:00",
  recurrenceType: "weekly", recurrenceConfig: { weekdays: [1, 3] }, repeatReminderEnabled: true,
  repeatReminderIntervalMinutes: 30, startDate: "2026-10-01", endDate: null,
  createdAt: "2026-10-01T00:00:00Z", updatedAt: "2026-10-01T00:00:00Z",
};
const completion = { id: "fictional-completion", taskId: task.id, title: task.title, occurrenceDate: "2026-10-01", completedAt: "2026-10-01T01:00:00Z", createdAt: "2026-10-01T01:00:00Z" };
const subtaskCompletion = { id: "fictional-step-completion", taskId: task.id, subtaskId: "fictional-subtask", occurrenceDate: "2026-10-01", completedAt: "2026-10-01T00:59:00Z", createdAt: "2026-10-01T00:59:00Z" };

describe("Todo task backups", () => {
  it("round-trips occurrence and subtask completion records through the existing ZIP contract", async () => {
    mocks.list.mockResolvedValue([task]);
    mocks.completions.mockResolvedValue([completion]);
    mocks.subtaskCompletions.mockResolvedValue([subtaskCompletion]);
    await exportTaskData(DEFAULT_SETTINGS, false);
    const blob = mocks.download.mock.calls.at(-1)?.[0] as Blob;
    const payload = await readTaskData(new File([blob], "todo.zip"), 8 * 1024 * 1024);
    expect(payload.subscriptions).toEqual([]);
    expect(payload.taskBackup).toEqual({ tasks: [task], completions: [completion], subtaskCompletions: [subtaskCompletion] });
    expect(payload.settings).toHaveProperty("timezone", DEFAULT_SETTINGS.timezone);
    const zip = await JSZip.loadAsync(new Uint8Array(await blob.arrayBuffer()));
    const data = JSON.parse(await zip.file("data.json")!.async("string"));
    expect(data.data.settings).not.toHaveProperty("telegramBotToken");
  });

  it("reads legacy task JSON with absent subtask completion data", async () => {
    const file = new File([JSON.stringify({ kind: "renewlet-export", schemaVersion: 1, exportedAt: "2026-10-01T00:00:00Z", data: { subscriptions: [], taskBackup: { tasks: [task], completions: [completion] } } })], "legacy.json");
    const payload = await readTaskData(file, 8 * 1024 * 1024);
    expect(payload.taskBackup?.subtaskCompletions).toEqual([]);
    expect(payload.taskBackup?.completions).toEqual([completion]);
  });

  it("rejects an oversized file before reading it", async () => {
    await expect(readTaskData(new File(["{}"], "large.json"), 1)).rejects.toThrow("TODO_BACKUP_TOO_LARGE");
  });
});
