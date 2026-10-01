import { bundledChinaWorkdayCalendar, fetchChinaWorkdayCalendar, hasBundledChinaWorkdayYear, type WorkdayCalendar } from "@renewlet/shared/workday-calendar";
import type { Env } from "./types";

/** Published calendars are immutable; unavailable years are retried daily. */
export async function loadWorkdayCalendar(env: Env, year: number): Promise<WorkdayCalendar> {
  if (hasBundledChinaWorkdayYear(year)) return bundledChinaWorkdayCalendar;
  const cached = await env.DB.prepare("SELECT calendar_json, retry_after FROM workday_calendar_cache WHERE year = ?")
    .bind(year).first<{ calendar_json: string | null; retry_after: number }>();
  if (cached?.calendar_json) return { ...bundledChinaWorkdayCalendar, ...JSON.parse(cached.calendar_json) };
  if (cached && cached.retry_after > Date.now()) return bundledChinaWorkdayCalendar;
  try {
    const calendar = await fetchChinaWorkdayCalendar(year);
    await env.DB.prepare("INSERT INTO workday_calendar_cache (year, calendar_json, retry_after) VALUES (?, ?, 0) ON CONFLICT(year) DO UPDATE SET calendar_json = excluded.calendar_json, retry_after = 0")
      .bind(year, JSON.stringify(calendar)).run();
    return { ...bundledChinaWorkdayCalendar, ...calendar };
  } catch (error) {
    console.warn(JSON.stringify({ event: "workday_calendar_unavailable", year, error: String(error) }));
    await env.DB.prepare("INSERT INTO workday_calendar_cache (year, calendar_json, retry_after) VALUES (?, NULL, ?) ON CONFLICT(year) DO UPDATE SET retry_after = excluded.retry_after")
      .bind(year, Date.now() + 86_400_000).run();
    return bundledChinaWorkdayCalendar;
  }
}
