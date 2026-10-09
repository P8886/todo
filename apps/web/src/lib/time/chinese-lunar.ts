import { lunarDateParts } from "@renewlet/shared/lunar-tasks";
import { assertDateOnly, type DateOnly } from "@/lib/time/date-only";
import type { Locale } from "@/i18n/locales";

const chineseMonths = ["正月", "二月", "三月", "四月", "五月", "六月", "七月", "八月", "九月", "十月", "十一月", "腊月"];
const englishMonths = ["First", "Second", "Third", "Fourth", "Fifth", "Sixth", "Seventh", "Eighth", "Ninth", "Tenth", "Eleventh", "Twelfth"];

/** 日期显示与待办循环共用农历换算，避免依赖不同运行时的 ICU 历表。 */
export function isChineseLunarCalendarSupported(_locale: Locale): boolean {
  return true;
}

export function formatChineseLunarDateOnly(date: DateOnly | string, locale: Locale): string | null {
  const lunar = lunarDateParts(assertDateOnly(date));
  if (locale === "zh-CN") return `${lunar.leap ? "闰" : ""}${chineseMonths[lunar.month - 1]}${lunar.day}日`;
  return `${englishMonths[lunar.month - 1]} Month${lunar.leap ? "bis" : ""} ${lunar.day}`;
}

export function formatChineseLunarDateOnlyCompact(date: DateOnly | string, locale: Locale): string | null {
  const lunar = lunarDateParts(assertDateOnly(date));
  if (locale === "zh-CN") return `${lunar.leap ? "闰" : ""}${chineseMonths[lunar.month - 1]!.replace(/月$/u, "")}·${lunar.day}`;
  return `${lunar.month}${lunar.leap ? "bis" : ""}/${lunar.day}`;
}
