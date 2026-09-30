import { describe, expect, it } from "vitest";
import { dateOnlyInZone, localTimeInZone, safeTimeZone } from "./time";

describe("Worker timezone formatting", () => {
  it("formats each date independently when a timezone is reused", () => {
    const first = new Date("2026-09-30T01:30:00Z");
    const next = new Date("2026-10-01T02:30:00Z");
    expect(dateOnlyInZone(first, "Asia/Shanghai")).toBe("2026-09-30");
    expect(localTimeInZone(first, "Asia/Shanghai")).toBe("09:30");
    expect(dateOnlyInZone(next, "Asia/Shanghai")).toBe("2026-10-01");
    expect(localTimeInZone(next, "Asia/Shanghai")).toBe("10:30");
  });

  it("updates daylight saving offsets when the same timezone is reused", () => {
    expect(localTimeInZone(new Date("2026-03-08T06:30:00Z"), "America/New_York")).toBe("01:30");
    expect(localTimeInZone(new Date("2026-03-08T07:30:00Z"), "America/New_York")).toBe("03:30");
  });

  it("keeps dates and times separate between timezones", () => {
    const now = new Date("2026-09-30T17:30:00Z");
    expect(dateOnlyInZone(now, "Asia/Shanghai")).toBe("2026-10-01");
    expect(dateOnlyInZone(now, "UTC")).toBe("2026-09-30");
    expect(localTimeInZone(now, "UTC")).toBe("17:30");
    expect(localTimeInZone(now, "Asia/Shanghai")).toBe("01:30");
  });

  it("uses UTC for an invalid historical timezone", () => {
    const now = new Date("2026-09-30T17:30:00Z");
    expect(safeTimeZone("Invalid/Timezone")).toBe("UTC");
    expect(dateOnlyInZone(now, "Invalid/Timezone")).toBe("2026-09-30");
    expect(localTimeInZone(now, "Invalid/Timezone")).toBe("17:30");
  });
});
