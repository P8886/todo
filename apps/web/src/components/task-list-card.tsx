import { useEffect, useState } from "react";
import { BellRing, Pencil, Trash2 } from "lucide-react";
import type { ApiTask, ApiTaskOccurrence } from "@renewlet/shared/schemas/tasks";
import { getTaskReminderDecision, taskLocalDate, taskScheduleOccurrence } from "@renewlet/shared/tasks";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { useI18n } from "@/i18n/I18nProvider";
import type { MessageKey } from "@/i18n/messages";
import { cn } from "@/lib/utils";

interface TaskListCardProps {
  task: ApiTask | ApiTaskOccurrence;
  occurrence?: ApiTaskOccurrence;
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

export function TaskListCard({ task, occurrence, busy, onCompletedChange, onEdit, onDelete }: TaskListCardProps) {
  const { t, formatDateOnly } = useI18n();
  const [now, setNow] = useState(() => Date.now());
  const isTodayOccurrence = occurrence ? occurrence.occurrenceDate === taskLocalDate(new Date(), task.timezone) : false;
  const recurrenceKey = `tasks.recurrence.${task.recurrenceType}` as MessageKey;
  useEffect(() => {
    if (!occurrence || occurrence.completed || !task.enabled || taskLocalDate(new Date(), task.timezone) !== occurrence.occurrenceDate) return;
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, [occurrence?.completed, occurrence?.occurrenceDate, task.enabled, task.timezone]);
  const reminderMinutes = occurrence ? minutesUntilReminder(task, occurrence, now) : null;
  return (
    <article className={cn("rounded-xl border border-border bg-card p-4 shadow-card", !task.enabled && "opacity-65")}>
      <div className="flex items-start gap-3">
        {occurrence && onCompletedChange ? (
          <Checkbox
            className="mt-1 h-5 w-5"
            checked={occurrence.completed}
            disabled={busy}
            aria-label={occurrence.completed ? t("tasks.markIncomplete") : t("tasks.markComplete")}
            onCheckedChange={(checked) => onCompletedChange(checked === true)}
          />
        ) : null}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className={cn("font-medium text-foreground", occurrence?.completed && "text-muted-foreground line-through")}>{task.title}</h3>
            {!task.enabled ? <Badge variant="secondary">{t("common.disabled")}</Badge> : null}
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
            <span className="inline-flex items-center gap-1.5"><BellRing className="h-3.5 w-3.5" />{task.reminderTime}</span>
            {occurrence && !isTodayOccurrence ? <span>{formatDateOnly(occurrence.occurrenceDate)}</span> : null}
            <span>{t(recurrenceKey)}</span>
            {task.repeatReminderEnabled ? <span>{t("tasks.repeatEveryMinutes", { minutes: task.repeatReminderIntervalMinutes })}</span> : null}
            {reminderMinutes !== null ? (
              <span className="font-medium text-primary">
                {reminderMinutes === 0 ? t("tasks.reminderDueNow") : t("tasks.nextReminderInMinutes", { minutes: reminderMinutes })}
              </span>
            ) : null}
            {occurrence?.completedAt ? <span>{t("tasks.completedAt", { time: new Date(occurrence.completedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) })}</span> : null}
            {!occurrence && task.nextOccurrenceDate ? <span>{t("tasks.nextOccurrence", { date: formatDateOnly(task.nextOccurrenceDate) })}</span> : null}
          </div>
          {task.notes ? <p className="mt-2 line-clamp-2 text-sm text-muted-foreground">{task.notes}</p> : null}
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
