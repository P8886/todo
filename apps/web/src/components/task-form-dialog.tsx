import { useEffect, useState, type FormEvent } from "react";
import type { ApiTask, ApiTaskOccurrence, TaskCreateBody, TaskRecurrenceType, TaskSubtask } from "@renewlet/shared/schemas/tasks";
import { isTaskOccurrenceOnDate } from "@renewlet/shared/tasks";
import { lunarDateParts, lunarYearDate } from "@renewlet/shared/lunar-tasks";
import { TaskSubtaskChecklist } from "@/components/task-subtask-checklist";
import { DateOnlyPickerField } from "@/components/date-only-picker-field";
import { TimePicker } from "@/components/ui/time-picker";
import { Checkbox } from "@/components/ui/checkbox";
import { toast } from "@/components/ui/sonner";
import { useSetTaskCompleted, useTaskCompletions } from "@/hooks/use-tasks";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { FormField, FormFieldRow } from "@/components/ui/form-field";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useI18n } from "@/i18n/I18nProvider";
import { useSettings } from "@/hooks/use-settings";
import { useZonedToday } from "@/hooks/use-zoned-today";
import { taskReminderPresetDateTime, type TaskReminderPreset } from "@/lib/time/task-reminder-presets";
import { DEFAULT_SETTINGS } from "@/types/subscription";

interface TaskFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  task: ApiTask | ApiTaskOccurrence | null;
  submitting: boolean;
  onSubmit: (body: TaskCreateBody) => Promise<void>;
}

const recurrenceTypes: TaskRecurrenceType[] = ["none", "daily", "weekdays", "weekly", "monthly", "yearly"];
const weekdays = [1, 2, 3, 4, 5, 6, 7] as const;
const monthDays = Array.from({ length: 31 }, (_, index) => index + 1);
const months = Array.from({ length: 12 }, (_, index) => index + 1);
const lunarMonths = ["正月", "二月", "三月", "四月", "五月", "六月", "七月", "八月", "九月", "十月", "冬月", "腊月"];
const lunarDays = ["初一", "初二", "初三", "初四", "初五", "初六", "初七", "初八", "初九", "初十", "十一", "十二", "十三", "十四", "十五", "十六", "十七", "十八", "十九", "二十", "廿一", "廿二", "廿三", "廿四", "廿五", "廿六", "廿七", "廿八", "廿九", "三十"];
const reminderPresets = [
  { value: "now", label: "tasks.timePreset.now" },
  { value: "fiveMinutes", label: "tasks.timePreset.fiveMinutes" },
  { value: "tenMinutes", label: "tasks.timePreset.tenMinutes" },
  { value: "thirtyMinutes", label: "tasks.timePreset.thirtyMinutes" },
  { value: "tomorrowSameTime", label: "tasks.timePreset.tomorrowSameTime" },
] as const;

export function TaskFormDialog({ open, onOpenChange, task, submitting, onSubmit }: TaskFormDialogProps) {
  const { t, locale } = useI18n();
  const settings = useSettings().data;
  const timeZone = task?.timezone ?? settings?.timezone ?? DEFAULT_SETTINGS.timezone;
  const today = useZonedToday(timeZone);
  const [title, setTitle] = useState("");
  const [notes, setNotes] = useState("");
  const [subtasks, setSubtasks] = useState<TaskSubtask[]>([]);
  const [enabled, setEnabled] = useState(true);
  const [showInCalendar, setShowInCalendar] = useState(true);
  const [completionDate, setCompletionDate] = useState("");
  const completionsQuery = useTaskCompletions();
  const setCompleted = useSetTaskCompleted();
  const completion = completionsQuery.data?.find((item) => item.taskId === task?.id && item.occurrenceDate === completionDate);
  const canComplete = task !== null && completionDate !== "" && isTaskOccurrenceOnDate(task, completionDate);
  const [startDate, setStartDate] = useState<string>(today);
  const [endDate, setEndDate] = useState("");
  const [reminderTime, setReminderTime] = useState("09:00");
  const [recurrenceType, setRecurrenceType] = useState<TaskRecurrenceType>("none");
  const [selectedWeekdays, setSelectedWeekdays] = useState<number[]>([]);
  const [selectedMonthDays, setSelectedMonthDays] = useState<number[]>([]);
  const [selectedYearDates, setSelectedYearDates] = useState<string[]>([]);
  const [yearMonth, setYearMonth] = useState(1);
  const [yearDay, setYearDay] = useState(1);
  const [lunarEnabled, setLunarEnabled] = useState(false);
  const [missingDatePolicy, setMissingDatePolicy] = useState<"skip" | "nearest" | undefined>();
  const [missingDateOpen, setMissingDateOpen] = useState(false);
  const [pendingBody, setPendingBody] = useState<TaskCreateBody | null>(null);
  const lunar = lunarEnabled && (recurrenceType === "monthly" || recurrenceType === "yearly");
  const lunarDayLabel = (day: number) => locale === "zh-CN" ? lunarDays[day - 1]! : t("tasks.lunarDay", { day });
  const lunarMonthLabel = (month: number) => {
    const label = locale === "zh-CN" ? lunarMonths[Math.abs(month) - 1]! : t("tasks.lunarMonth", { month: Math.abs(month) });
    return month < 0 ? t("tasks.lunarLeapMonth", { month: label }) : label;
  };
  const yearDateLabel = (date: string) => {
    if (!lunar) return date;
    const [month, day] = date.split("-");
    return `${lunarMonthLabel(Number.parseInt(month!, 10) * (month!.endsWith("L") ? -1 : 1))} ${lunarDayLabel(Number(day))}`;
  };
  const [repeatEnabled, setRepeatEnabled] = useState(false);
  const [repeatInterval, setRepeatInterval] = useState(30);
  const yearMonthDayCount = lunar ? 30 : new Date(Date.UTC(2000, yearMonth, 0)).getUTCDate();
  const yearDate = `${String(Math.abs(yearMonth)).padStart(2, "0")}${lunar && yearMonth < 0 ? "L" : ""}-${String(yearDay).padStart(2, "0")}`;
  const monthEndWouldApply = selectedMonthDays.length > 0
    ? selectedMonthDays.some((day) => day > 28)
    : Number(startDate.slice(8, 10)) > 28;
  const yearLeapWouldApply = selectedYearDates.length > 0
    ? selectedYearDates.includes("02-29")
    : startDate.slice(5) === "02-29";

  useEffect(() => {
    if (!open) return;
    setTitle(task?.title ?? "");
    setNotes(task?.notes ?? "");
    setSubtasks(task ? task.subtasks : []);
    setEnabled(task?.enabled ?? true);
    setShowInCalendar(task?.showInCalendar ?? true);
    setCompletionDate(task && "occurrenceDate" in task ? task.occurrenceDate : task?.nextOccurrenceDate ?? task?.startDate ?? "");
    setStartDate(task?.startDate ?? today);
    setEndDate(task?.endDate ?? "");
    setReminderTime(task?.reminderTime ?? "09:00");
    setRecurrenceType(task?.recurrenceType === "custom-weekly" ? "weekly" : task?.recurrenceType ?? "none");
    setSelectedWeekdays(task?.recurrenceConfig.weekdays ?? []);
    setSelectedMonthDays(task?.recurrenceConfig.monthDays ?? []);
    setSelectedYearDates(task?.recurrenceConfig.yearDates ?? []);
    const isLunar = task?.recurrenceConfig.calendar === "lunar";
    setLunarEnabled(isLunar);
    setMissingDatePolicy(task?.recurrenceConfig.missingDatePolicy);
    setMissingDateOpen(false);
    setPendingBody(null);
    const start = task?.startDate ?? today;
    const anchor = isLunar ? lunarDateParts(start) : null;
    setYearMonth(anchor ? anchor.month * (anchor.leap ? -1 : 1) : Number(start.slice(5, 7)));
    setYearDay(anchor ? anchor.day : Number(start.slice(8, 10)));
    setRepeatEnabled(task?.repeatReminderEnabled ?? false);
    setRepeatInterval(task?.repeatReminderIntervalMinutes ?? 30);
  }, [open, task, today]);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const recurrenceConfig: TaskCreateBody["recurrenceConfig"] = { weekdays: [] };
    if (recurrenceType === "weekly") recurrenceConfig.weekdays = selectedWeekdays;
    if (recurrenceType === "monthly") recurrenceConfig.monthDays = selectedMonthDays;
    if (recurrenceType === "yearly") recurrenceConfig.yearDates = selectedYearDates;
    if (lunar) {
      recurrenceConfig.calendar = "lunar";
      if (recurrenceType === "monthly" && selectedMonthDays.length === 0) recurrenceConfig.monthDays = [lunarDateParts(startDate).day];
      if (recurrenceType === "yearly" && selectedYearDates.length === 0) recurrenceConfig.yearDates = [lunarYearDate(startDate)];
      if (missingDatePolicy !== undefined) recurrenceConfig.missingDatePolicy = missingDatePolicy;
    }
    const body: TaskCreateBody = {
      title,
      notes: notes.trim() ? notes : null,
      enabled,
      showInCalendar,
      subtasks,
      reminderTime,
      recurrenceType,
      recurrenceConfig,
      repeatReminderEnabled: repeatEnabled,
      repeatReminderIntervalMinutes: repeatInterval,
      startDate,
      endDate: endDate || null,
    };
    if (lunar && missingDatePolicy === undefined) {
      const anchor = lunarDateParts(startDate);
      const needsPolicy = recurrenceType === "monthly"
        ? (selectedMonthDays.length > 0 ? selectedMonthDays.includes(30) : anchor.day === 30)
        : (selectedYearDates.length > 0 ? selectedYearDates : [lunarYearDate(startDate)])
          .some((date) => date.endsWith("-30") || date.includes("L"));
      if (needsPolicy) {
        setPendingBody(body);
        setMissingDateOpen(true);
        return;
      }
    }
    await onSubmit(body);
  };

  const chooseMissingDatePolicy = async (policy: "skip" | "nearest") => {
    setMissingDatePolicy(policy);
    setMissingDateOpen(false);
    if (pendingBody !== null) {
      await onSubmit({ ...pendingBody, recurrenceConfig: { ...pendingBody.recurrenceConfig, missingDatePolicy: policy } });
      setPendingBody(null);
    }
  };

  const toggleWeekday = (day: number, checked: boolean) => {
    setSelectedWeekdays((current) => checked
      ? [...current, day].sort((a, b) => a - b)
      : current.filter((value) => value !== day));
  };

  const toggleMonthDay = (day: number, checked: boolean) => {
    setSelectedMonthDays((current) => checked
      ? [...current, day].sort((left, right) => left - right)
      : current.filter((value) => value !== day));
    if (!lunar && checked && day > 28) toast.info(t("tasks.monthEndNotice"));
  };

  const addYearDate = () => {
    if (selectedYearDates.includes(yearDate)) return;
    setSelectedYearDates((current) => [...current, yearDate].sort());
    if (!lunar && yearDate === "02-29") toast.info(t("tasks.yearLeapNotice"));
  };

  const applyReminderPreset = (preset: TaskReminderPreset) => {
    const selected = taskReminderPresetDateTime(preset, timeZone, new Date());
    setStartDate(selected.startDate);
    setReminderTime(selected.reminderTime);
    if (endDate && endDate < selected.startDate) setEndDate("");
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl" closeLabel={t("common.close")}>
        <DialogHeader>
          <DialogTitle>{task ? t("tasks.editTask") : t("tasks.addTask")}</DialogTitle>
          <DialogDescription>{t("tasks.formDescription")}</DialogDescription>
        </DialogHeader>
        <form className="grid gap-5" onSubmit={(event) => void handleSubmit(event)}>
          <div className="grid gap-2">
            <Label htmlFor="task-title">{t("tasks.title")}</Label>
            <Input id="task-title" value={title} onChange={(event) => setTitle(event.target.value)} maxLength={160} required autoFocus />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="task-notes">{t("tasks.notes")}</Label>
            <Textarea id="task-notes" value={notes} onChange={(event) => setNotes(event.target.value)} maxLength={5000} />
          </div>
          <fieldset className="grid gap-3">
            <legend className="text-sm font-medium">{t("tasks.subtasks")}</legend>
            {subtasks.map((subtask, index) => (
              <div key={subtask.id} className="flex items-center gap-2">
                <Input
                  aria-label={t("tasks.subtaskTitle", { index: index + 1 })}
                  placeholder={t("tasks.subtaskPlaceholder")}
                  value={subtask.title}
                  maxLength={160}
                  required
                  onChange={(event) => setSubtasks((current) => current.map((item) => item.id === subtask.id ? { ...item, title: event.target.value } : item))}
                />
                <Button type="button" variant="outline" onClick={() => setSubtasks((current) => current.filter((item) => item.id !== subtask.id))}>
                  {t("common.delete")}
                </Button>
              </div>
            ))}
            <Button type="button" variant="outline" onClick={() => setSubtasks((current) => [...current, { id: crypto.randomUUID(), title: "" }])}>
              {t("tasks.addSubtask")}
            </Button>
          </fieldset>
          <FormFieldRow alignAt="sm" rowClassName="sm:grid-cols-2">
            <FormField id="task-start-date" label={t("tasks.startDate")}>
              {(field) => <DateOnlyPickerField id={field.id} value={startDate} onChange={(value) => {
                if (!value) return;
                setStartDate(value);
                if (!lunar && recurrenceType === "monthly" && selectedMonthDays.length === 0 && Number(value.slice(8, 10)) > 28) toast.info(t("tasks.monthEndNotice"));
                if (!lunar && recurrenceType === "yearly" && selectedYearDates.length === 0 && value.slice(5) === "02-29") toast.info(t("tasks.yearLeapNotice"));
              }} placeholder={t("tasks.startDate")} />}
            </FormField>
            <FormField id="task-end-date" label={t("tasks.endDate")}>
              {(field) => <DateOnlyPickerField id={field.id} minDate={startDate} value={endDate} onChange={(value) => setEndDate(value ?? "")} placeholder={t("tasks.endDate")} clearable />}
            </FormField>
            <FormField id="task-reminder-time" label={t("tasks.reminderTime")}>
              {(field) => <TimePicker id={field.id} value={reminderTime} onChange={setReminderTime} ariaLabel={t("tasks.reminderTime")} />}
            </FormField>
            <FormField id="task-recurrence" label={t("tasks.repeat")}>
              {(field) => (
                <select
                  id={field.id}
                  className="h-10 rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  value={recurrenceType}
                  onChange={(event) => {
                    const nextType = event.target.value as TaskRecurrenceType;
                    setRecurrenceType(nextType);
                    if (!lunarEnabled && nextType === "monthly" && monthEndWouldApply) toast.info(t("tasks.monthEndNotice"));
                    if (!lunarEnabled && nextType === "yearly" && yearLeapWouldApply) toast.info(t("tasks.yearLeapNotice"));
                  }}
                >
                  {recurrenceTypes.map((type) => <option key={type} value={type}>{t(`tasks.recurrence.${type}`)}</option>)}
                </select>
              )}
            </FormField>
          </FormFieldRow>
          {(settings?.showLunarCalendar || task?.recurrenceConfig.calendar === "lunar") && (recurrenceType === "monthly" || recurrenceType === "yearly") ? (
            <div className="flex items-center justify-between rounded-lg border border-border px-4 py-3">
              <div><Label htmlFor="task-lunar">{t("tasks.lunar")}</Label><p className="mt-1 text-sm text-muted-foreground">{t("tasks.lunarDescription")}</p></div>
              <Switch id="task-lunar" checked={lunarEnabled} onCheckedChange={(checked) => {
                setLunarEnabled(checked);
                setSelectedMonthDays([]);
                setSelectedYearDates([]);
                setMissingDatePolicy(undefined);
                const anchor = checked ? lunarDateParts(startDate) : null;
                setYearMonth(anchor ? anchor.month * (anchor.leap ? -1 : 1) : Number(startDate.slice(5, 7)));
                setYearDay(anchor ? anchor.day : Number(startDate.slice(8, 10)));
              }} />
            </div>
          ) : null}
          {!lunar && recurrenceType === "monthly" && monthEndWouldApply ? (
            <p role="status" className="text-sm text-muted-foreground">{t("tasks.monthEndNotice")}</p>
          ) : null}
          {!lunar && recurrenceType === "yearly" && yearLeapWouldApply ? (
            <p role="status" className="text-sm text-muted-foreground">{t("tasks.yearLeapNotice")}</p>
          ) : null}
          <div className="grid gap-2" role="group" aria-label={t("tasks.timePresets")}>
            <p className="text-xs font-medium text-muted-foreground">{t("tasks.timePresets")}</p>
            <div className="flex flex-wrap gap-2">
              {reminderPresets.map(({ value, label }) => (
                <Button key={value} type="button" variant="outline" size="sm" disabled={submitting} onClick={() => applyReminderPreset(value)}>
                  {t(label)}
                </Button>
              ))}
            </div>
          </div>
          {recurrenceType === "weekly" ? (
            <fieldset className="grid gap-3 rounded-xl border border-border bg-muted/20 p-3 sm:p-4">
              <legend className="px-1 text-sm font-semibold">{t("tasks.selectWeekdays")}</legend>
              <div className="grid grid-cols-4 gap-2 sm:grid-cols-7">
                {weekdays.map((day) => (
                  <label key={day} className="cursor-pointer">
                    <input
                      className="peer sr-only"
                      type="checkbox"
                      checked={selectedWeekdays.includes(day)}
                      onChange={(event) => toggleWeekday(day, event.target.checked)}
                    />
                    <span className="flex min-h-10 items-center justify-center rounded-lg border border-border bg-background px-2 text-sm font-medium text-muted-foreground transition-colors hover:border-primary/50 peer-checked:border-primary peer-checked:bg-primary/10 peer-checked:text-primary peer-focus-visible:ring-2 peer-focus-visible:ring-ring peer-focus-visible:ring-offset-2">
                      {t(`tasks.weekday.${day}`)}
                    </span>
                  </label>
                ))}
              </div>
              {recurrenceType === "weekly" && selectedWeekdays.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t("tasks.startDateAnchorHint")}</p>
              ) : null}
            </fieldset>
          ) : null}
          {recurrenceType === "monthly" ? (
            <fieldset className="grid gap-3 rounded-xl border border-border bg-muted/20 p-3 sm:p-4">
              <legend className="px-1 text-sm font-semibold">{t("tasks.selectMonthDays")}</legend>
              <div className="grid grid-cols-7 gap-1.5 sm:gap-2">
                {(lunar ? monthDays.slice(0, 30) : monthDays).map((day) => (
                  <label key={day} className="cursor-pointer">
                    <input
                      className="peer sr-only"
                      type="checkbox"
                      aria-label={lunar ? lunarDayLabel(day) : t("tasks.monthDay", { day })}
                      checked={selectedMonthDays.includes(day)}
                      onChange={(event) => toggleMonthDay(day, event.target.checked)}
                    />
                    <span className="flex aspect-square min-h-9 items-center justify-center rounded-lg border border-border bg-background text-sm font-medium text-muted-foreground transition-colors hover:border-primary/50 peer-checked:border-primary peer-checked:bg-primary/10 peer-checked:text-primary peer-focus-visible:ring-2 peer-focus-visible:ring-ring peer-focus-visible:ring-offset-2">
                      {lunar ? lunarDayLabel(day) : day}
                    </span>
                  </label>
                ))}
              </div>
              {selectedMonthDays.length === 0 ? <p className="text-sm text-muted-foreground">{t("tasks.startDateAnchorHint")}</p> : null}
            </fieldset>
          ) : null}
          {recurrenceType === "yearly" ? (
            <fieldset className="grid gap-3 rounded-xl border border-border bg-muted/20 p-3 sm:p-4">
              <legend className="px-1 text-sm font-semibold">{t("tasks.selectYearDates")}</legend>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-end">
                <label className="grid min-w-0 gap-1.5 text-sm font-medium">
                  {t("tasks.yearMonth")}
                  <select className="h-10 w-full rounded-lg border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" value={yearMonth} onChange={(event) => {
                    const month = Number(event.target.value);
                    setYearMonth(month);
                    setYearDay((day) => Math.min(day, lunar ? 30 : new Date(Date.UTC(2000, month, 0)).getUTCDate()));
                  }}>
                    {(lunar ? months.flatMap((month) => [month, -month]) : months).map((month) => <option key={month} value={month}>{lunar ? lunarMonthLabel(month) : month}</option>)}
                  </select>
                </label>
                <label className="grid min-w-0 gap-1.5 text-sm font-medium">
                  {t("tasks.yearDay")}
                  <select className="h-10 w-full rounded-lg border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" value={yearDay} onChange={(event) => setYearDay(Number(event.target.value))}>
                    {Array.from({ length: yearMonthDayCount }, (_, index) => index + 1).map((day) => <option key={day} value={day}>{lunar ? lunarDayLabel(day) : day}</option>)}
                  </select>
                </label>
                <Button className="col-span-2 h-10 sm:col-span-1" type="button" variant="outline" disabled={selectedYearDates.includes(yearDate) || submitting} onClick={addYearDate}>
                  {t("tasks.addYearDate")}
                </Button>
              </div>
              <div className="flex min-h-9 flex-wrap gap-2">
                {selectedYearDates.map((date) => (
                  <Button key={date} className="rounded-full border-primary/30 bg-primary/10 text-primary hover:bg-primary/20" type="button" variant="outline" size="sm" aria-label={t("tasks.removeYearDate", { date })}
                    onClick={() => setSelectedYearDates((current) => current.filter((value) => value !== date))}>
                    {yearDateLabel(date)} ×
                  </Button>
                ))}
              </div>
              {selectedYearDates.length === 0 ? <p className="text-sm text-muted-foreground">{t("tasks.startDateAnchorHint")}</p> : null}
            </fieldset>
          ) : null}
          {lunar && missingDatePolicy !== undefined ? (
            <div className="flex items-center justify-between gap-3 text-sm text-muted-foreground">
              <span>{t("tasks.lunarPolicy", { policy: t(missingDatePolicy === "skip" ? "tasks.lunarSkip" : "tasks.lunarNearest") })}</span>
              <Button type="button" variant="ghost" size="sm" onClick={() => { setPendingBody(null); setMissingDateOpen(true); }}>{t("common.edit")}</Button>
            </div>
          ) : null}
          <div className="rounded-lg border border-border bg-muted/30 p-4">
            <div className="flex items-center justify-between gap-4">
              <div>
                <Label htmlFor="task-repeat-reminder">{t("tasks.repeatUntilCompleted")}</Label>
                <p className="mt-1 text-sm text-muted-foreground">{t("tasks.repeatUntilCompletedDescription")}</p>
              </div>
              <Switch id="task-repeat-reminder" checked={repeatEnabled} onCheckedChange={setRepeatEnabled} />
            </div>
            {repeatEnabled ? (
              <div className="mt-4 grid gap-2">
                <Label htmlFor="task-repeat-interval">{t("tasks.reminderIntervalMinutes")}</Label>
                <Input
                  id="task-repeat-interval"
                  type="number"
                  min={1}
                  max={1440}
                  list="task-repeat-interval-options"
                  value={repeatInterval}
                  onChange={(event) => setRepeatInterval(Number(event.target.value))}
                  required
                />
                <datalist id="task-repeat-interval-options">
                  {[5, 10, 15, 30, 60, 120, 180, 360, 720, 1440].map((value) => <option key={value} value={value} />)}
                </datalist>
              </div>
            ) : null}
          </div>
          <div className="flex items-center justify-between rounded-lg border border-border px-4 py-3">
            <Label htmlFor="task-enabled">{t("tasks.enabled")}</Label>
            <Switch id="task-enabled" checked={enabled} onCheckedChange={setEnabled} />
          </div>
          <div className="flex items-center justify-between rounded-lg border border-border px-4 py-3">
            <Label htmlFor="task-show-in-calendar">{t("tasks.showInCalendar")}</Label>
            <Switch id="task-show-in-calendar" checked={showInCalendar} onCheckedChange={setShowInCalendar} />
          </div>
          {task ? (
            <div className="grid gap-3 rounded-lg border border-border p-4">
              <Label htmlFor="task-completion-date">{t("tasks.completionDate")}</Label>
              <DateOnlyPickerField
                id="task-completion-date"
                value={completionDate}
                onChange={(value) => { if (value) setCompletionDate(value); }}
                placeholder={t("tasks.completionDate")}
                minDate={task.startDate}
                maxDate={task.endDate ?? undefined}
              />
              <label className="flex items-center gap-2 text-sm">
                <Checkbox
                  checked={completion !== undefined}
                  disabled={!canComplete || completionsQuery.isPending || completionsQuery.isError || setCompleted.isPending}
                  onCheckedChange={(checked) => {
                    void setCompleted.mutateAsync({ id: task.id, occurrenceDate: completionDate, completed: checked === true })
                      .catch(() => toast.error(t("tasks.completionFailed")));
                  }}
                />
                {t("tasks.markComplete")}
              </label>
              {task.subtasks.length > 0 ? (
                <TaskSubtaskChecklist task={task} occurrenceDate={completionDate} disabled={!canComplete || setCompleted.isPending} />
              ) : null}
              {!canComplete ? <p className="text-sm text-muted-foreground">{t("tasks.selectOccurrenceDate")}</p> : null}
            </div>
          ) : null}
          <p className="text-sm text-muted-foreground">{t("tasks.notificationChannelsHint")}</p>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={submitting}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" disabled={submitting || !title.trim() || subtasks.some((item) => !item.title.trim())}>
              {submitting ? t("common.saving") : t("common.save")}
            </Button>
          </DialogFooter>
        </form>
        <Dialog open={missingDateOpen} onOpenChange={setMissingDateOpen}>
          <DialogContent className="sm:max-w-md" closeLabel={t("common.close")}>
            <DialogHeader><DialogTitle>{t("tasks.lunarMissingTitle")}</DialogTitle><DialogDescription>{t("tasks.lunarMissingDescription")}</DialogDescription></DialogHeader>
            <div className="grid gap-3">
              <Button type="button" variant="outline" className="h-auto flex-col items-start whitespace-normal px-4 py-3 text-left" disabled={submitting} onClick={() => void chooseMissingDatePolicy("skip")}>
                <span>{t("tasks.lunarSkip")}</span><span className="mt-1 text-sm font-normal text-muted-foreground">{t("tasks.lunarSkipDescription")}</span>
              </Button>
              <Button type="button" variant="outline" className="h-auto flex-col items-start whitespace-normal px-4 py-3 text-left" disabled={submitting} onClick={() => void chooseMissingDatePolicy("nearest")}>
                <span>{t("tasks.lunarNearest")}</span><span className="mt-1 text-sm font-normal text-muted-foreground">{t("tasks.lunarNearestDescription")}</span>
              </Button>
            </div>
            <DialogFooter><Button type="button" variant="ghost" onClick={() => setMissingDateOpen(false)}>{t("tasks.lunarBack")}</Button></DialogFooter>
          </DialogContent>
        </Dialog>
      </DialogContent>
    </Dialog>
  );
}
