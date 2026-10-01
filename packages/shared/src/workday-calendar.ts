import { Temporal } from "@js-temporal/polyfill";
import snapshot from "../data/china-workdays.json";
import { isValidDateOnly } from "./runtime";

/** Exceptions to Monday–Friday: true = makeup workday, false = holiday. */
export type WorkdayCalendar = Record<string, boolean>;

export function parseChinaWorkdayCalendar(value: unknown, year: number): WorkdayCalendar {
  if (!Array.isArray(value) || value.length === 0 || value.length > 100) throw new Error("Invalid holiday calendar");
  const calendar: WorkdayCalendar = {};
  for (const entry of value) {
    if (!entry || typeof entry !== "object" || !Array.isArray(entry.range)
      || entry.range.length < 1 || entry.range.length > 2
      || entry.type !== "holiday" && entry.type !== "workingday") throw new Error("Invalid holiday entry");
    const [first, last = first] = entry.range;
    if (typeof first !== "string" || typeof last !== "string" || !isValidDateOnly(first) || !isValidDateOnly(last)
      || !first.startsWith(`${year}-`) || !last.startsWith(`${year}-`) || last < first) throw new Error("Invalid holiday range");
    for (let date = Temporal.PlainDate.from(first); date.toString() <= last; date = date.add({ days: 1 })) {
      const key = date.toString();
      const workday = entry.type === "workingday";
      if (calendar[key] !== undefined && calendar[key] !== workday) throw new Error("Conflicting holiday entries");
      calendar[key] = workday;
    }
  }
  if (calendar[`${year}-10-01`] !== false) throw new Error("Incomplete holiday calendar");
  return calendar;
}

export const bundledChinaWorkdayCalendar: WorkdayCalendar = Object.assign({},
  ...Object.entries(snapshot).map(([year, entries]) => parseChinaWorkdayCalendar(entries, Number(year))));

export function hasBundledChinaWorkdayYear(year: number): boolean {
  return Object.hasOwn(snapshot, String(year));
}

export function chinaWorkdayCalendarUrl(year: number): string {
  return `https://raw.githubusercontent.com/bastengao/chinese-holidays-data/master/data/${year}.json`;
}

export async function fetchChinaWorkdayCalendar(year: number, fetcher: typeof fetch = fetch): Promise<WorkdayCalendar> {
  if (!Number.isInteger(year) || year < 2000 || year > 2100) throw new Error("Invalid holiday year");
  const response = await fetcher(chinaWorkdayCalendarUrl(year), { signal: AbortSignal.timeout(3_000) });
  if (!response.ok) throw new Error(`Holiday calendar HTTP ${response.status}`);
  // This public dataset is small; reject oversized responses before parsing.
  const reader = response.body?.getReader();
  if (!reader) throw new Error("Empty holiday response");
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > 65_536) throw new Error("Holiday response too large");
      chunks.push(value);
    }
  } finally {
    await reader.cancel();
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return parseChinaWorkdayCalendar(JSON.parse(new TextDecoder().decode(bytes)), year);
}

export function isChinaWorkday(date: string, calendar?: WorkdayCalendar): boolean {
  return calendar?.[date] ?? bundledChinaWorkdayCalendar[date] ?? (Temporal.PlainDate.from(date).dayOfWeek <= 5);
}
