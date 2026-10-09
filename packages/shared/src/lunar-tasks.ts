import { LunarMonth, LunarYear, Solar } from "lunar-typescript";
import type { ApiTask } from "./schemas/tasks";

const dates = new Map<string, { year: number; month: number; leap: boolean; day: number }>();

export function lunarDateParts(date: string) {
  const cached = dates.get(date);
  if (cached !== undefined) return cached;
  const [year, month, day] = date.split("-").map(Number);
  const lunar = Solar.fromYmd(year!, month!, day!).getLunar();
  const value = {
    year: lunar.getYear(),
    month: Math.abs(lunar.getMonth()),
    leap: lunar.getMonth() < 0,
    day: lunar.getDay(),
  };
  if (dates.size >= 2_048) dates.clear();
  dates.set(date, value);
  return value;
}

export function lunarYearDate(date: string): string {
  const lunar = lunarDateParts(date);
  return `${String(lunar.month).padStart(2, "0")}${lunar.leap ? "L" : ""}-${String(lunar.day).padStart(2, "0")}`;
}

export function isLunarTaskOccurrence(task: Pick<ApiTask, "startDate" | "recurrenceType" | "recurrenceConfig">, date: string): boolean {
  const current = lunarDateParts(date);
  const nearest = task.recurrenceConfig.missingDatePolicy === "nearest";
  const matchesDay = (day: number) => current.day === day
    || nearest && day === 30 && current.day === 29
      && LunarMonth.fromYm(current.year, current.month * (current.leap ? -1 : 1))!.getDayCount() === 29;
  if (task.recurrenceType === "monthly") {
    const selected = task.recurrenceConfig.monthDays;
    const days = selected && selected.length > 0 ? selected : [lunarDateParts(task.startDate).day];
    return days.some(matchesDay);
  }
  const selected = task.recurrenceConfig.yearDates;
  const dates = selected && selected.length > 0 ? selected : [lunarYearDate(task.startDate)];
  return dates.some((value) => {
    const [monthCode, day] = value.split("-");
    const month = Number.parseInt(monthCode!, 10);
    const leap = monthCode!.endsWith("L");
    if (current.month !== month || !matchesDay(Number(day))) return false;
    if (current.leap === leap) return true;
    // 闰月当年不存在时，使用同名普通月份；小月缺少三十时使用二十九。
    return leap && !current.leap && nearest && LunarYear.fromYear(current.year).getLeapMonth() !== month;
  });
}

export function nextLunarTaskOccurrenceDate(
  task: Pick<ApiTask, "startDate" | "endDate" | "recurrenceType" | "recurrenceConfig">,
  fromDate: string,
  inclusive: boolean,
): string | null {
  const start = fromDate > task.startDate ? fromDate : task.startDate;
  if (task.endDate && start > task.endDate) return null;
  const firstYear = lunarDateParts(start).year;
  const lastYear = task.endDate ? lunarDateParts(task.endDate).year : 9999;
  const anchor = lunarDateParts(task.startDate);
  for (let year = firstYear; year <= lastYear; year += 1) {
    let earliest: string | null = null;
    for (const month of LunarYear.fromYear(year).getMonthsInYear()) {
      // 按月生成候选日期，避免逐日扫描让间隔十年以上的闰月任务失去下次提醒。
      for (let day = 1; day <= month.getDayCount(); day += 1) {
        if (task.recurrenceType === "monthly") {
          const selected = task.recurrenceConfig.monthDays;
          const days = selected && selected.length > 0 ? selected : [anchor.day];
          if (!days.includes(day) && !(day === 29 && days.includes(30) && task.recurrenceConfig.missingDatePolicy === "nearest")) continue;
        } else {
          const selected = task.recurrenceConfig.yearDates;
          const dates = selected && selected.length > 0 ? selected : [lunarYearDate(task.startDate)];
          if (!dates.some((value) => Number.parseInt(value, 10) === Math.abs(month.getMonth()))) continue;
          if (!dates.some((value) => Number(value.split("-")[1]) === day || day === 29 && value.endsWith("-30") && task.recurrenceConfig.missingDatePolicy === "nearest")) continue;
        }
        const date = Solar.fromJulianDay(month.getFirstJulianDay() + day - 1).toYmd();
        if (date < start || !inclusive && date === fromDate || task.endDate && date > task.endDate) continue;
        if (isLunarTaskOccurrence(task, date) && (earliest === null || date < earliest)) earliest = date;
      }
    }
    if (earliest !== null) return earliest;
  }
  return null;
}
