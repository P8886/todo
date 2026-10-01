import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { afterEach, expect, it, vi } from "vitest";
import { loadWorkdayCalendar } from "./workday-calendar";
import type { Env } from "./types";

afterEach(() => vi.unstubAllGlobals());

it("persists a complete year and caches unavailable years without repeated requests", async () => {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync(new URL("../migrations/0049_workday_calendar_cache.sql", import.meta.url), "utf8"));
  const env = { DB: { prepare: (sql: string) => ({ bind: (...values: (string | number)[]) => ({
    first: async () => db.prepare(sql).get(...values) ?? null,
    run: async () => db.prepare(sql).run(...values),
  }) }) } } as unknown as Env;
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify([
    { type: "holiday", range: ["2027-10-01", "2027-10-07"] },
    { type: "workingday", range: ["2027-01-02"] },
  ])));
  vi.stubGlobal("fetch", fetcher);
  try {
    expect((await loadWorkdayCalendar(env, 2027))["2027-01-02"]).toBe(true);
    expect((await loadWorkdayCalendar(env, 2027))["2027-10-07"]).toBe(false);
    expect(fetcher).toHaveBeenCalledTimes(1);
    fetcher.mockResolvedValue(new Response("missing", { status: 404 }));
    await loadWorkdayCalendar(env, 2028);
    await loadWorkdayCalendar(env, 2028);
    expect(fetcher).toHaveBeenCalledTimes(2);
  } finally { db.close(); }
});
