import { describe, expect, it, vi } from "vitest";
import worker, { workerProductRouteManifest } from "./index";
vi.mock("./notification-channel-send", () => ({ sendChannel: vi.fn(), sendChannels: vi.fn() }));

describe("Todo product boundaries", () => {
  it("retains task CRUD, occurrence completions, authentication and backup endpoints", () => {
    const routes = workerProductRouteManifest();
    for (const path of ["/api/app/tasks", "/api/app/tasks/today", "/api/app/tasks/completions", "/api/app/tasks/{id}/completions/{occurrenceDate}", "/api/app/auth/login", "/api/app/settings", "/api/app/import/apply", "/api/app/cloud-backups", "/api/app/notifications/history"]) {
      expect(routes.some((route) => route.path === path)).toBe(true);
    }
    expect(routes.filter((route) => /subscriptions|public-status|calendar-feed|ai\/|media\/|api-tokens/.test(route.path))).toEqual([]);
  });

  it("does not expose subscription endpoints", async () => {
    const request = new Request("http://localhost/api/app/subscriptions") as Parameters<NonNullable<typeof worker.fetch>>[0];
    const response = await worker.fetch!(request, {} as never, {} as never);
    expect(response.status).toBe(404);
  });
});
