import type { ApiTask } from "@renewlet/shared/schemas/tasks";
import { Checkbox } from "@/components/ui/checkbox";
import { toast } from "@/components/ui/sonner";
import { useSetTaskSubtaskCompleted, useTaskSubtaskCompletions } from "@/hooks/use-tasks";
import { useI18n } from "@/i18n/I18nProvider";

export function TaskSubtaskChecklist({ task, occurrenceDate, disabled, showOccurrenceDate = false, defaultOpen = false }: {
  task: ApiTask;
  occurrenceDate: string;
  disabled: boolean;
  showOccurrenceDate?: boolean;
  defaultOpen?: boolean;
}) {
  const { t, formatDateOnly } = useI18n();
  const query = useTaskSubtaskCompletions();
  const setCompleted = useSetTaskSubtaskCompleted();
  const completedIds = new Set(query.data?.filter((item) => item.taskId === task.id && item.occurrenceDate === occurrenceDate).map((item) => item.subtaskId));
  const completedCount = task.subtasks.filter((item) => completedIds.has(item.id)).length;
  return (
    <details className="mt-3 rounded-md border border-border p-3" open={defaultOpen}>
      <summary className="cursor-pointer text-sm font-medium">
        {t("tasks.subtaskProgress", { completed: completedCount, total: task.subtasks.length })}
        {showOccurrenceDate ? <span className="ml-2 font-normal text-muted-foreground">{formatDateOnly(occurrenceDate)}</span> : null}
      </summary>
      <div className="mt-3 grid gap-3">
        {task.subtasks.map((item) => (
          <label key={item.id} className="flex items-center gap-2 text-sm">
            <Checkbox
              className="cursor-pointer"
              checked={completedIds.has(item.id)}
              disabled={disabled || query.isPending || query.isError || setCompleted.isPending}
              onCheckedChange={(checked) => {
                void setCompleted.mutateAsync({ id: task.id, subtaskId: item.id, occurrenceDate, completed: checked === true })
                  .catch(() => toast.error(t("tasks.completionFailed")));
              }}
            />
            <span className={completedIds.has(item.id) ? "text-muted-foreground line-through" : ""}>{item.title}</span>
          </label>
        ))}
        {query.isError ? <p className="text-sm text-destructive">{t("tasks.completionFailed")}</p> : null}
      </div>
    </details>
  );
}
