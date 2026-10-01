import { describe, expect, it, vi } from "vitest";
import goSnapshot from "../../../apps/docker-server/internal/workdaycalendar/china-workdays.json";
import snapshot from "../data/china-workdays.json";
import { fetchChinaWorkdayCalendar, isChinaWorkday, parseChinaWorkdayCalendar } from "./workday-calendar";

describe("China workday calendar", () => {
  it("skips holidays and includes makeup weekends", () => {
    for (let day = 1; day <= 7; day++) expect(isChinaWorkday(`2026-10-0${day}`)).toBe(false);
    expect(isChinaWorkday("2026-10-08")).toBe(true);
    expect(isChinaWorkday("2026-10-10")).toBe(true);
    expect(isChinaWorkday("2026-09-20")).toBe(true);
    expect(isChinaWorkday("2026-10-11")).toBe(false);
    expect(isChinaWorkday("2026-02-16")).toBe(false);
    expect(isChinaWorkday("2026-02-28")).toBe(true);
  });
  it("uses downloaded exceptions", () => {
    expect(isChinaWorkday("2027-10-01", { "2027-10-01": false })).toBe(false);
    expect(isChinaWorkday("2027-01-02", { "2027-01-02": true })).toBe(true);
  });
  it("rejects invalid and conflicting datasets", () => {
    expect(() => parseChinaWorkdayCalendar([], 2027)).toThrow();
    expect(() => parseChinaWorkdayCalendar([{ type: "holiday", range: ["2027-02-30"] }], 2027)).toThrow();
    expect(() => parseChinaWorkdayCalendar([{ type: "holiday", range: ["2026-10-01"] }], 2027)).toThrow();
    expect(() => parseChinaWorkdayCalendar([
      { type: "holiday", range: ["2027-10-01"] }, { type: "workingday", range: ["2027-10-01"] },
    ], 2027)).toThrow();
  });
  it("loads the entire year and rejects upstream errors", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify([
      { type: "holiday", range: ["2027-10-01", "2027-10-07"] },
      { type: "workingday", range: ["2027-01-02"] },
    ])));
    const calendar = await fetchChinaWorkdayCalendar(2027, fetcher);
    expect(calendar["2027-10-07"]).toBe(false);
    expect(calendar["2027-01-02"]).toBe(true);
    fetcher.mockResolvedValue(new Response("not found", { status: 404 }));
    await expect(fetchChinaWorkdayCalendar(2028, fetcher)).rejects.toThrow("404");
    fetcher.mockResolvedValue(new Response("x".repeat(65_537)));
    await expect(fetchChinaWorkdayCalendar(2028, fetcher)).rejects.toThrow("too large");
  });
  it("keeps Go and TypeScript data identical", () => {
    expect(goSnapshot).toEqual(snapshot);
  });
});
