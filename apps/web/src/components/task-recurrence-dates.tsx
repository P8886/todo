import { useEffect, useId, useState, type ReactNode } from "react";
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp, X } from "lucide-react";
import { lunarDateParts, lunarYearDate } from "@renewlet/shared/lunar-tasks";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { useI18n } from "@/i18n/I18nProvider";
import { cn } from "@/lib/utils";

interface TaskRecurrenceDatesProps {
  recurrenceType: "weekly" | "monthly" | "yearly";
  startDate: string;
  lunar: boolean;
  showLunar: boolean;
  weekdays: number[];
  monthDays: number[];
  yearDates: string[];
  onLunarChange: (checked: boolean) => void;
  onWeekdayToggle: (day: number, checked: boolean) => void;
  onMonthDayToggle: (day: number, checked: boolean) => void;
  onYearDateToggle: (date: string, checked: boolean) => void;
  onClearDates: () => void;
  notice?: string | undefined;
  children?: ReactNode;
}

const weekdays = [1, 2, 3, 4, 5, 6, 7] as const;
const months = Array.from({ length: 12 }, (_, index) => index + 1);
const lunarMonths = ["正月", "二月", "三月", "四月", "五月", "六月", "七月", "八月", "九月", "十月", "冬月", "腊月"];
const lunarDays = ["初一", "初二", "初三", "初四", "初五", "初六", "初七", "初八", "初九", "初十", "十一", "十二", "十三", "十四", "十五", "十六", "十七", "十八", "十九", "二十", "廿一", "廿二", "廿三", "廿四", "廿五", "廿六", "廿七", "廿八", "廿九", "三十"];

export function TaskRecurrenceDates({
  recurrenceType, startDate, lunar, showLunar, weekdays: selectedWeekdays,
  monthDays, yearDates, onLunarChange, onWeekdayToggle, onMonthDayToggle,
  onYearDateToggle, onClearDates, notice, children,
}: TaskRecurrenceDatesProps) {
  const { t, locale, formatDateOnly } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const [monthOpen, setMonthOpen] = useState(false);
  const [month, setMonth] = useState(1);
  const editorId = useId();
  const lunarId = useId();
  const weekdayLabels = weekdays.map((day) => t(`tasks.weekday.${day}`));
  const separator = locale === "zh-CN" ? "、" : ", ";
  const lunarAnchor = lunar ? lunarDateParts(startDate) : null;
  const startWeekday = new Date(`${startDate}T12:00:00Z`).getUTCDay();
  const anchorWeekday = startWeekday === 0 ? 7 : startWeekday;
  const anchorMonthDay = lunarAnchor ? lunarAnchor.day : Number(startDate.slice(8, 10));
  const anchorYearDate = lunar ? lunarYearDate(startDate) : startDate.slice(5);
  const dayLabel = (day: number) => lunar
    ? locale === "zh-CN" ? lunarDays[day - 1]! : t("tasks.lunarDay", { day })
    : String(day);
  const monthLabel = (value: number) => {
    if (!lunar) return t("tasks.monthLabel", { month: value });
    const label = locale === "zh-CN" ? lunarMonths[Math.abs(value) - 1]! : t("tasks.lunarMonth", { month: Math.abs(value) });
    return value < 0 ? t("tasks.lunarLeapMonth", { month: label }) : label;
  };
  const yearDate = (day: number) => `${String(Math.abs(month)).padStart(2, "0")}${lunar && month < 0 ? "L" : ""}-${String(day).padStart(2, "0")}`;
  const yearDateLabel = (date: string) => {
    if (!lunar) return formatDateOnly(`2000-${date}`, "monthDay");
    const [monthCode, day] = date.split("-");
    const value = Number.parseInt(monthCode!, 10) * (monthCode!.endsWith("L") ? -1 : 1);
    return `${monthLabel(value)} ${dayLabel(Number(day))}`;
  };

  useEffect(() => {
    setExpanded(false);
    setMonthOpen(false);
  }, [recurrenceType]);

  useEffect(() => {
    const anchor = lunar ? lunarDateParts(startDate) : null;
    setMonth(anchor ? anchor.month * (anchor.leap ? -1 : 1) : Number(startDate.slice(5, 7)));
    setMonthOpen(false);
  }, [lunar, startDate]);

  let selectedCount: number;
  let summary: string;
  let pickerLabel: string;
  if (recurrenceType === "weekly") {
    selectedCount = selectedWeekdays.length;
    const days = selectedCount > 0 ? selectedWeekdays : [anchorWeekday];
    summary = t("tasks.summaryWeekly", { days: days.map((day) => weekdayLabels[day - 1]!).join(separator) });
    pickerLabel = t("tasks.selectWeekdays");
  } else if (recurrenceType === "monthly") {
    selectedCount = monthDays.length;
    const days = selectedCount > 0 ? monthDays : [anchorMonthDay];
    summary = t(lunar ? "tasks.summaryLunarMonthly" : "tasks.summaryMonthly", { days: days.map(dayLabel).join(separator) });
    pickerLabel = t("tasks.selectMonthDays");
  } else {
    selectedCount = yearDates.length;
    const dates = selectedCount > 0 ? yearDates : [anchorYearDate];
    summary = t("tasks.summaryYearly", { dates: dates.map(yearDateLabel).join(separator) });
    pickerLabel = t("tasks.yearDateSelectionHelp");
  }
  const monthDayCount = lunar ? 30 : recurrenceType === "yearly" ? new Date(Date.UTC(2000, month, 0)).getUTCDate() : 31;
  const days = recurrenceType === "weekly" ? weekdays : Array.from({ length: monthDayCount }, (_, index) => index + 1);

  return (
    <section aria-label={t("tasks.recurrenceDates")} className="min-w-0 rounded-xl border border-border bg-muted/20 p-3 sm:p-4">
      <div className="mb-3 flex items-center justify-between gap-3">
        <span className="text-xs font-medium text-muted-foreground">{t("tasks.recurrenceDates")}</span>
        {showLunar && recurrenceType !== "weekly" ? (
          <div className="flex items-center gap-2">
            <Label htmlFor={lunarId} className="text-xs">{t("tasks.lunar")}</Label>
            <Switch id={lunarId} checked={lunar} onCheckedChange={onLunarChange} />
          </div>
        ) : null}
      </div>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="break-words text-base font-semibold leading-relaxed" title={summary}>{summary}</p>
          <p className="mt-1 text-xs text-muted-foreground">
            {selectedCount > 0 ? t("tasks.customDatesCount", { count: selectedCount }) : t("tasks.followStartDate")}
          </p>
        </div>
        <Button type="button" variant="outline" size="sm" className="shrink-0 border-primary/25 bg-primary/5 text-primary hover:bg-primary/10" aria-expanded={expanded} aria-controls={editorId} onClick={() => setExpanded((value) => !value)}>
          {t(expanded ? "tasks.collapseDateSelection" : "tasks.chooseDates")}
          {expanded ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
        </Button>
      </div>
      {expanded ? (
        <div id={editorId} className="mt-4 border-t border-border pt-3">
          <div className="mb-3 flex items-center justify-between gap-3">
            <span className="text-xs text-muted-foreground">{pickerLabel}</span>
            <Button type="button" variant="link" size="sm" className="h-auto shrink-0 p-0 text-xs" onClick={onClearDates}>{t("tasks.clearSelectedDates")}</Button>
          </div>
          {recurrenceType === "yearly" ? (
            <div className="mb-3 flex items-center justify-between gap-3">
              <Popover open={monthOpen} onOpenChange={setMonthOpen}>
                <PopoverTrigger asChild>
                  <Button type="button" variant="outline" size="sm" aria-label={t("tasks.yearMonth")} className="min-w-28 justify-between bg-background">
                    {monthLabel(month)}<ChevronDown className="h-3 w-3 text-muted-foreground" />
                  </Button>
                </PopoverTrigger>
                <PopoverContent align="start" className="w-64 p-2" aria-label={t("tasks.yearMonth")}>
                  <div className="grid max-h-72 grid-cols-3 gap-1 overflow-y-auto" role="group" aria-label={t("tasks.yearMonth")}>
                    {(lunar ? months.flatMap((value) => [value, -value]) : months).map((value) => (
                      <Button key={value} type="button" variant="outline" size="sm" className={cn("min-w-0 px-1 text-xs", month === value && "border-primary bg-primary/10 text-primary")} aria-pressed={month === value} onClick={() => { setMonth(value); setMonthOpen(false); }}>
                        {monthLabel(value)}
                      </Button>
                    ))}
                  </div>
                </PopoverContent>
              </Popover>
              <div className="flex gap-1">
                <Button type="button" variant="outline" size="icon" className="h-8 w-8" aria-label={t("calendar.previousMonth")} onClick={() => setMonth((value) => (Math.abs(value) + 10) % 12 + 1)}><ChevronLeft className="h-4 w-4" /></Button>
                <Button type="button" variant="outline" size="icon" className="h-8 w-8" aria-label={t("calendar.nextMonth")} onClick={() => setMonth((value) => Math.abs(value) % 12 + 1)}><ChevronRight className="h-4 w-4" /></Button>
              </div>
            </div>
          ) : null}
          <div className="grid grid-cols-7 gap-1.5" role="group" aria-label={pickerLabel}>
            {days.map((day) => {
              let checked: boolean;
              let label: string;
              let isAnchor: boolean;
              const date = yearDate(day);
              if (recurrenceType === "weekly") {
                checked = selectedWeekdays.includes(day);
                label = t("tasks.weekdayOption", { day: weekdayLabels[day - 1]! });
                isAnchor = day === anchorWeekday;
              } else if (recurrenceType === "monthly") {
                checked = monthDays.includes(day);
                label = lunar ? dayLabel(day) : t("tasks.monthDay", { day });
                isAnchor = day === anchorMonthDay;
              } else {
                checked = yearDates.includes(date);
                label = yearDateLabel(date);
                isAnchor = date === anchorYearDate;
              }
              return (
                <Button key={day} type="button" variant="outline" aria-label={label} aria-pressed={checked} className={cn("relative h-11 min-w-0 bg-background px-0 text-xs text-muted-foreground sm:text-sm", checked && "border-primary bg-primary/10 text-primary hover:bg-primary/20")} onClick={() => {
                  if (recurrenceType === "weekly") onWeekdayToggle(day, !checked);
                  else if (recurrenceType === "monthly") onMonthDayToggle(day, !checked);
                  else onYearDateToggle(date, !checked);
                }}>
                  {recurrenceType === "weekly" ? t("tasks.weekdayOption", { day: weekdayLabels[day - 1]! }) : dayLabel(day)}
                  {selectedCount === 0 && isAnchor ? <span aria-hidden="true" className="absolute bottom-1 h-1 w-1 rounded-full bg-muted-foreground/70" /> : null}
                </Button>
              );
            })}
          </div>
          {recurrenceType === "yearly" && yearDates.length > 0 ? (
            <div className="mt-3 flex flex-wrap gap-1.5">
              {yearDates.map((date) => (
                <Button key={date} type="button" variant="outline" size="sm" className="h-7 rounded-full border-primary/30 bg-primary/10 px-2 text-xs text-primary" aria-label={t("tasks.removeYearDate", { date: yearDateLabel(date) })} onClick={() => onYearDateToggle(date, false)}>
                  {yearDateLabel(date)}<X className="h-3 w-3" />
                </Button>
              ))}
            </div>
          ) : null}
          <p className="mt-3 text-xs text-muted-foreground">{t("tasks.startDateAnchorHint")}</p>
        </div>
      ) : null}
      {notice ? <p role="status" className="mt-3 text-xs text-muted-foreground">{notice}</p> : null}
      {children}
    </section>
  );
}
