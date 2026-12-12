import { useEffect, useState } from "react";
import { BellRing, Pencil, Trash2 } from "lucide-react";
import type { ApiTask, ApiTaskOccurrence } from "@renewlet/shared/schemas/tasks";
import { getTaskReminderDecision, taskLocalDate, taskScheduleOccurrence } from "@renewlet/shared/tasks";
import { TaskSubtaskChecklist } from "@/components/task-subtask-checklist";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { useI18n } from "@/i18n/I18nProvider";
import type { MessageKey } from "@/i18n/messages";
import { cn } from "@/lib/utils";

interface TaskListCardProps {
  task: ApiTask | ApiTaskOccurrence;
  occurrence?: ApiTaskOccurrence;
  todayOccurrence?: ApiTaskOccurrence;
  completedOccurrenceDate?: string;
  busy?: boolean;
  onCompletedChange?: (completed: boolean) => void;
  onEdit?: () => void;
  onDelete?: () => void;
}

function minutesUntilReminder(task: ApiTask, occurrence: ApiTaskOccurrence, now: number): number | null {
  const currentInstant = new Date(now);
  if (!task.enabled || occurrence.completed || taskLocalDate(currentInstant, task.timezone) !== occurrence.occurrenceDate) return null;
  if (getTaskReminderDecision(task, currentInstant)?.due) return 0;
  const scheduledAt = Date.parse(taskScheduleOccurrence(task, occurrence.occurrenceDate).scheduledInstantUtc);
  if (now < scheduledAt) return Math.max(1, Math.ceil((scheduledAt - now) / 60_000));
  if (!task.repeatReminderEnabled) return null;
  const elapsedMinutes = Math.floor((now - scheduledAt) / 60_000);
  const nextRepeatIndex = Math.floor(elapsedMinutes / task.repeatReminderIntervalMinutes) + 1;
  const nextReminderAt = scheduledAt + nextRepeatIndex * task.repeatReminderIntervalMinutes * 60_000;
  if (taskLocalDate(new Date(nextReminderAt), task.timezone) !== occurrence.occurrenceDate) return null;
  return Math.max(1, Math.ceil((nextReminderAt - now) / 60_000));
}

function isTaskOverdue(task: ApiTask, occurrence: ApiTaskOccurrence, now: number): boolean {
  return task.enabled && !occurrence.completed
    && now > Date.parse(taskScheduleOccurrence(task, occurrence.occurrenceDate).scheduledInstantUtc);
}

export function TaskListCard({ task, occurrence, todayOccurrence, completedOccurrenceDate, busy, onCompletedChange, onEdit, onDelete }: TaskListCardProps) {
  const { t, formatDateOnly } = useI18n();
  const [now, setNow] = useState(() => Date.now());
  const statusOccurrence = occurrence ?? todayOccurrence;
  const subtaskOccurrenceDate = statusOccurrence?.occurrenceDate ?? completedOccurrenceDate;
  const isTodayOccurrence = occurrence ? occurrence.occurrenceDate === taskLocalDate(new Date(), task.timezone) : false;
  const recurrenceKey = `tasks.recurrence.${task.recurrenceType}` as MessageKey;
  useEffect(() => {
    if (!statusOccurrence || statusOccurrence.completed || !task.enabled || taskLocalDate(new Date(), task.timezone) !== statusOccurrence.occurrenceDate) return;
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, [statusOccurrence, task.enabled, task.timezone]);
  const isOverdue = statusOccurrence ? isTaskOverdue(task, statusOccurrence, now) : false;
  const reminderMinutes = occurrence ? minutesUntilReminder(task, occurrence, now) : null;
  let reminderText: string | null = null;
  if (reminderMinutes !== null) {
    if (reminderMinutes === 0) {
      reminderText = t("tasks.reminderDueNow");
    } else if (reminderMinutes > 60) {
      const hours = Math.floor(reminderMinutes / 60);
      const minutes = reminderMinutes % 60;
      reminderText = t(isOverdue ? "tasks.nextRepeatReminderInHoursMinutes" : "tasks.nextReminderInHoursMinutes", { hours, minutes });
    } else {
      reminderText = t(isOverdue ? "tasks.nextRepeatReminderInMinutes" : "tasks.nextReminderInMinutes", { minutes: reminderMinutes });
    }
  }
  return (
    <article className={cn("min-w-0 rounded-xl border border-border bg-card p-4 shadow-card", isOverdue && "border-task-overdue/45 task-overdue-surface", !task.enabled && "opacity-65")}>
      <div className="flex items-start gap-3">
        {occurrence && onCompletedChange ? (
          <Checkbox
            className="mt-1 h-5 w-5 cursor-pointer"
            checked={occurrence.completed}
            disabled={busy}
            aria-label={occurrence.completed ? t("tasks.markIncomplete") : t("tasks.markComplete")}
            onCheckedChange={(checked) => onCompletedChange(checked === true)}
          />
        ) : null}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className={cn("wrap-anywhere font-medium text-foreground", occurrence?.completed && "text-muted-foreground line-through")}>{task.title}</h3>
            {isOverdue ? <Badge variant="outline" className="border-task-overdue/45 bg-task-overdue/10 text-task-overdue-foreground">{t("tasks.scheduledTimePassed")}</Badge> : null}
            {!task.enabled ? <Badge variant="secondary">{t("common.disabled")}</Badge> : null}
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
            <span className={cn("inline-flex items-center gap-1.5", isOverdue && "font-medium text-task-overdue-foreground")}><BellRing className="h-3.5 w-3.5" />{task.reminderTime}</span>
            {occurrence && !isTodayOccurrence ? <span>{formatDateOnly(occurrence.occurrenceDate)}</span> : null}
            <span>{t(recurrenceKey)}{task.recurrenceConfig.calendar === "lunar" ? ` · ${t("tasks.lunar")}` : ""}</span>
            {task.repeatReminderEnabled ? <span>{t("tasks.repeatEveryMinutes", { minutes: task.repeatReminderIntervalMinutes })}</span> : null}
            {reminderMinutes !== null ? (
              <span className="font-medium text-primary">
                {reminderText}
              </span>
            ) : null}
            {occurrence?.completedAt ? <span>{t("tasks.completedAt", { time: new Date(occurrence.completedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) })}</span> : null}
            {!occurrence && task.nextOccurrenceDate ? <span>{t("tasks.nextOccurrence", { date: formatDateOnly(task.nextOccurrenceDate) })}</span> : null}
          </div>
          {task.notes ? <p className="mt-2 line-clamp-2 text-sm text-muted-foreground">{task.notes}</p> : null}
          {task.subtasks.length > 0 && !subtaskOccurrenceDate ? (
            <details className="mt-3 rounded-md border border-border p-3">
              <summary className="cursor-pointer text-sm font-medium">{t("tasks.subtasks")}</summary>
              <ul className="mt-3 grid gap-2 text-sm">
                {task.subtasks.map((item) => <li key={item.id}>{item.title}</li>)}
              </ul>
            </details>
          ) : null}
          {task.subtasks.length > 0 && subtaskOccurrenceDate ? (
            <TaskSubtaskChecklist
              task={task}
              occurrenceDate={subtaskOccurrenceDate}
              disabled={busy === true || (statusOccurrence !== undefined && statusOccurrence.occurrenceDate > taskLocalDate(new Date(), task.timezone))}
              showOccurrenceDate={statusOccurrence === undefined}
            />
          ) : null}
        </div>
        {onEdit || onDelete ? (
          <div className="flex shrink-0 gap-1">
            {onEdit ? (
              <Button type="button" variant="ghost" size="icon" title={t("common.edit")} onClick={onEdit}>
                <Pencil className="h-4 w-4" /><span className="sr-only">{t("common.edit")}</span>
              </Button>
            ) : null}
            {onDelete ? (
              <Button type="button" variant="ghost" size="icon" className="text-destructive" title={t("common.delete")} onClick={onDelete}>
                <Trash2 className="h-4 w-4" /><span className="sr-only">{t("common.delete")}</span>
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>
    </article>
  );
}
