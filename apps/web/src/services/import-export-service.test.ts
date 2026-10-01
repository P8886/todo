import { expect, it, vi } from "vitest";
import { importSubscriptionSchema } from "@renewlet/shared/schemas/import-export";
import type { ImportPayload } from "@/lib/api/schemas/import-export";
import { importExportService } from "./import-export-service";
const mocks = vi.hoisted(() => ({ apiFetch: vi.fn<(url: string, schema: unknown, init: RequestInit) => Promise<unknown>>() }));
vi.mock("@/lib/api-client", () => ({ apiFetch: mocks.apiFetch }));

it("sends the complete task snapshot only in the final subscription chunk", async () => {
  mocks.apiFetch.mockResolvedValue({
    summary: { total: 0, creates: 0, replaces: 0, skips: 0, warnings: 0, errors: 0 }, items: [],
    includesSettings: false, includesCustomConfig: false, includesExchangeRateSnapshots: false, exchangeRateSnapshotsCount: 0,
  });
  const taskBackup = { tasks: [], subtaskCompletions: [], completions: [] };
  const payload: ImportPayload = {
    source: "renewlet", taskBackup,
    subscriptions: Array.from({ length: 201 }, (_, index) => importSubscriptionSchema.parse({
      name: "Imported", price: "12", currency: "USD", billingCycle: "monthly", category: "productivity", status: "active",
      pinned: false, publicHidden: false, startDate: "2026-05-21", nextBillingDate: "2026-06-21",
      autoRenew: false, autoCalculateNextBillingDate: true, tags: [], reminderDays: 3,
      repeatReminderEnabled: false, repeatReminderInterval: "1h", repeatReminderWindow: "72h",
      extra: { import: { source: "renewlet", sourceId: String(index), confidence: "high" } },
    })),
  };
  await importExportService.applyChunked(payload, "replace");
  expect(mocks.apiFetch).toHaveBeenCalledTimes(2);
  const first = JSON.parse(mocks.apiFetch.mock.calls[0]![2].body as string) as { payload: ImportPayload };
  const last = JSON.parse(mocks.apiFetch.mock.calls[1]![2].body as string) as { payload: ImportPayload };
  expect(first.payload).not.toHaveProperty("taskBackup");
  expect(last.payload.taskBackup).toEqual(taskBackup);
});
