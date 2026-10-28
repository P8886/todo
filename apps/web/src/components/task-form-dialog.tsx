import { useEffect, useState, type FormEvent } from "react";
import type { ApiTask, ApiTaskOccurrence, TaskCreateBody, TaskRecurrenceType, TaskSubtask } from "@renewlet/shared/schemas/tasks";
import { isTaskOccurrenceOnDate } from "@renewlet/shared/tasks";
import { lunarDateParts, lunarYearDate } from "@renewlet/shared/lunar-tasks";
import { TaskSubtaskChecklist } from "@/components/task-subtask-checklist";
import { TaskRecurrenceDates } from "@/components/task-recurrence-dates";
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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { FormField, FormFieldRow } from "@/components/ui/form-field";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useI18n } from "@/i18n/I18nProvider";
import { useSettings } from "@/hooks/use-settings";
import { useZonedToday } from "@/hooks/use-zoned-today";
import { DEFAULT_SETTINGS } from "@/types/subscription";

interface TaskFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  task: ApiTask | ApiTaskOccurrence | null;
  submitting: boolean;
  onSubmit: (body: TaskCreateBody) => Promise<void>;
}

const recurrenceTypes: TaskRecurrenceType[] = ["none", "daily", "weekdays", "weekly", "monthly", "yearly"];
export function TaskFormDialog({ open, onOpenChange, task, submitting, onSubmit }: TaskFormDialogProps) {
  const { t } = useI18n();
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
  const [cutoffEnabled, setCutoffEnabled] = useState(false);
  const [cutoffError, setCutoffError] = useState<string | null>(null);
  const [reminderTime, setReminderTime] = useState("09:00");
  const [recurrenceType, setRecurrenceType] = useState<TaskRecurrenceType>("none");
  const recurring = recurrenceType !== "none";
  const [selectedWeekdays, setSelectedWeekdays] = useState<number[]>([]);
  const [selectedMonthDays, setSelectedMonthDays] = useState<number[]>([]);
  const [selectedYearDates, setSelectedYearDates] = useState<string[]>([]);
  const [lunarEnabled, setLunarEnabled] = useState(false);
  const [missingDatePolicy, setMissingDatePolicy] = useState<"skip" | "nearest" | undefined>();
  const [missingDateOpen, setMissingDateOpen] = useState(false);
  const [pendingBody, setPendingBody] = useState<TaskCreateBody | null>(null);
  const lunar = lunarEnabled && (recurrenceType === "monthly" || recurrenceType === "yearly");
  const [repeatEnabled, setRepeatEnabled] = useState(false);
  const [repeatInterval, setRepeatInterval] = useState("30");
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
    setCutoffEnabled(task !== null && task.endDate !== null);
    setCutoffError(null);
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
    setRepeatEnabled(task?.repeatReminderEnabled ?? false);
    setRepeatInterval(String(task?.repeatReminderIntervalMinutes ?? 30));
  }, [open, task, today]);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (recurring && cutoffEnabled && (!endDate || endDate < startDate)) {
      setCutoffError(t(endDate ? "tasks.cutoffBeforeStart" : "tasks.cutoffDateRequired"));
      document.getElementById("task-end-date")?.focus();
      return;
    }
    setCutoffError(null);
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
      repeatReminderIntervalMinutes: Number(repeatInterval || "30"),
      startDate,
      endDate: recurring && cutoffEnabled ? endDate : null,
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

  const toggleYearDate = (date: string, checked: boolean) => {
    setSelectedYearDates((current) => checked
      ? [...current, date].sort()
      : current.filter((value) => value !== date));
    if (!lunar && checked && date === "02-29") toast.info(t("tasks.yearLeapNotice"));
  };

  let recurrenceNotice: string | undefined;
  if (!lunar && recurrenceType === "monthly" && monthEndWouldApply) recurrenceNotice = t("tasks.monthEndNotice");
  if (!lunar && recurrenceType === "yearly" && yearLeapWouldApply) recurrenceNotice = t("tasks.yearLeapNotice");

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto max-w-2xl" closeLabel={t("common.close")}>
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
            <FormField id="task-start-date" label={t(recurring ? "tasks.startDate" : "tasks.reminderDate")}>
              {(field) => <DateOnlyPickerField id={field.id} value={startDate} onChange={(value) => {
                if (!value) return;
                setStartDate(value);
                setCutoffError(null);
                if (!lunar && recurrenceType === "monthly" && selectedMonthDays.length === 0 && Number(value.slice(8, 10)) > 28) toast.info(t("tasks.monthEndNotice"));
                if (!lunar && recurrenceType === "yearly" && selectedYearDates.length === 0 && value.slice(5) === "02-29") toast.info(t("tasks.yearLeapNotice"));
              }} placeholder={t(recurring ? "tasks.startDate" : "tasks.reminderDate")} buttonClassName="h-auto min-h-16 bg-secondary py-3 hover:bg-secondary/80 [&>span]:overflow-visible [&>span]:whitespace-normal" />}
            </FormField>
            <FormField id="task-reminder-time" label={t("tasks.reminderTime")}>
              {(field) => <TimePicker id={field.id} value={reminderTime} onChange={setReminderTime} ariaLabel={t("tasks.reminderTime")} />}
            </FormField>
          </FormFieldRow>
          <p className="-mt-2 text-xs text-muted-foreground">{t(recurring ? "tasks.reminderRangeHelp" : "tasks.reminderDateHelp")}</p>
          <section aria-label={t("tasks.repeat")} className="min-w-0 rounded-xl border border-border bg-muted/20 p-3 sm:p-4">
            <FormField id="task-recurrence" label={t("tasks.repeat")}>
              {(field) => (
                <Select value={recurrenceType} onValueChange={(value) => {
                  const nextType = value as TaskRecurrenceType;
                  setRecurrenceType(nextType);
                  setCutoffError(null);
                  if (!lunarEnabled && nextType === "monthly" && monthEndWouldApply) toast.info(t("tasks.monthEndNotice"));
                  if (!lunarEnabled && nextType === "yearly" && yearLeapWouldApply) toast.info(t("tasks.yearLeapNotice"));
                }}>
                  <SelectTrigger id={field.id} className="border-border bg-secondary">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {recurrenceTypes.map((type) => <SelectItem key={type} value={type}>{t(`tasks.recurrence.${type}`)}</SelectItem>)}
                  </SelectContent>
                </Select>
              )}
            </FormField>
            {recurring ? (
              <div className="mt-4 border-t border-border pt-3">
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <Label htmlFor="task-cutoff-enabled">{t("tasks.enableCutoff")}</Label>
                    <p className="mt-1 text-xs text-muted-foreground">{t(cutoffEnabled ? "tasks.cutoffEnabledHelp" : "tasks.cutoffDisabledHelp")}</p>
                  </div>
                  <Switch id="task-cutoff-enabled" checked={cutoffEnabled} aria-controls="task-cutoff-fields" aria-expanded={cutoffEnabled} onCheckedChange={(checked) => {
                    setCutoffEnabled(checked);
                    setCutoffError(null);
                  }} />
                </div>
                {cutoffEnabled ? (
                  <div id="task-cutoff-fields" className="mt-4 border-t border-border pt-3">
                    <FormField id="task-end-date" label={t("tasks.endDate")} description={t("tasks.cutoffInclusiveHelp")} error={cutoffError}>
                      {(field) => <DateOnlyPickerField id={field.id} minDate={startDate} value={endDate} describedBy={field.describedBy} invalid={field.invalid} onChange={(value) => {
                        setEndDate(value ?? "");
                        setCutoffError(null);
                      }} placeholder={t("tasks.cutoffPlaceholder")} clearable />}
                    </FormField>
                  </div>
                ) : null}
              </div>
            ) : null}
          </section>
          {recurrenceType === "weekly" || recurrenceType === "monthly" || recurrenceType === "yearly" ? (
            <TaskRecurrenceDates
              recurrenceType={recurrenceType}
              startDate={startDate}
              lunar={lunar}
              showLunar={settings?.showLunarCalendar === true || task?.recurrenceConfig.calendar === "lunar"}
              weekdays={selectedWeekdays}
              monthDays={selectedMonthDays}
              yearDates={selectedYearDates}
              onLunarChange={(checked) => {
                setLunarEnabled(checked);
                setSelectedMonthDays([]);
                setSelectedYearDates([]);
                setMissingDatePolicy(undefined);
              }}
              onWeekdayToggle={toggleWeekday}
              onMonthDayToggle={toggleMonthDay}
              onYearDateToggle={toggleYearDate}
              onClearDates={() => {
                if (recurrenceType === "weekly") setSelectedWeekdays([]);
                if (recurrenceType === "monthly") setSelectedMonthDays([]);
                if (recurrenceType === "yearly") setSelectedYearDates([]);
              }}
              notice={recurrenceNotice}
            >
              {lunar && missingDatePolicy !== undefined ? (
                <div className="mt-3 flex items-center justify-between gap-3 border-t border-border pt-3 text-xs text-muted-foreground">
                  <span>{t("tasks.lunarPolicy", { policy: t(missingDatePolicy === "skip" ? "tasks.lunarSkip" : "tasks.lunarNearest") })}</span>
                  <Button type="button" variant="ghost" size="sm" onClick={() => { setPendingBody(null); setMissingDateOpen(true); }}>{t("common.edit")}</Button>
                </div>
              ) : null}
            </TaskRecurrenceDates>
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
                  value={repeatInterval}
                  onChange={(event) => setRepeatInterval(event.target.value.replace(/^0+(?=\d)/, ""))}
                  required
                />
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
              <label className="flex cursor-pointer items-center gap-2 text-sm">
                <Checkbox
                  className="cursor-pointer"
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
