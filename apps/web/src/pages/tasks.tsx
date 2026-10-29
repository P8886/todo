import { lazy, Suspense, useEffect, useMemo, useState, type ReactNode } from "react";
import { Temporal } from "@js-temporal/polyfill";
import { ChevronDown, Circle, ListTodo, Plus, Search } from "lucide-react";
import { nextTaskOccurrenceDate, taskLocalDate, taskScheduleOccurrence } from "@renewlet/shared/tasks";
import type { ApiTask, ApiTaskCompletion, ApiTaskOccurrence, TaskCreateBody } from "@renewlet/shared/schemas/tasks";
import { Header } from "@/components/header";
const TaskFormDialog = lazy(() => import("@/components/task-form-dialog").then((module) => ({ default: module.TaskFormDialog })));
import { TaskListCard } from "@/components/task-list-card";
import { TaskSubtaskChecklist } from "@/components/task-subtask-checklist";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/sonner";
import { QueryErrorState } from "@/components/query-error-state";
import {
  useCreateTask,
  useDeleteTask,
  useSetTaskCompleted,
  useTaskCompletions,
  useTasks,
  useTodayTasks,
  useUpdateTask,
} from "@/hooks/use-tasks";
import { useSettings } from "@/hooks/use-settings";
import { useZonedToday } from "@/hooks/use-zoned-today";
import { useI18n } from "@/i18n/I18nProvider";
import { useRouteReady } from "@/components/route-progress";
import { DEFAULT_SETTINGS } from "@/types/subscription";
import { cn } from "@/lib/utils";

const EMPTY_TODAY_TASKS: ApiTaskOccurrence[] = [];
const TASK_PERIOD_VIEWS = [
  { value: "week", label: "tasks.thisWeek" },
  { value: "month", label: "tasks.thisMonth" },
  { value: "year", label: "tasks.thisYear" },
] as const;
const TASK_TIME_RANGES = [
  { value: "today", label: "tasks.today" },
  ...TASK_PERIOD_VIEWS,
  { value: "all", label: "tasks.all" },
] as const;

type TaskPeriodView = typeof TASK_PERIOD_VIEWS[number]["value"];
type TaskTimeRange = typeof TASK_TIME_RANGES[number]["value"];
type TaskListView = "todo" | "completed";

function taskPeriodDateRange(period: TaskPeriodView, today: string): { start: string; end: string } {
  const date = Temporal.PlainDate.from(today);
  if (period === "week") {
    const start = date.subtract({ days: date.dayOfWeek - 1 });
    return { start: start.toString(), end: start.add({ days: 6 }).toString() };
  }
  if (period === "month") {
    const start = date.with({ day: 1 });
    return { start: start.toString(), end: start.add({ months: 1 }).subtract({ days: 1 }).toString() };
  }
  const start = date.with({ month: 1, day: 1 });
  return { start: start.toString(), end: start.add({ years: 1 }).subtract({ days: 1 }).toString() };
}

function taskCompletionIsInTimeRange(completion: ApiTaskCompletion, timeRange: TaskTimeRange, today: string): boolean {
  if (timeRange === "all") return true;
  const range = timeRange === "today" ? { start: today, end: today } : taskPeriodDateRange(timeRange, today);
  return completion.occurrenceDate >= range.start && completion.occurrenceDate <= range.end;
}

function matchesTaskSearch(title: string, notes: string | undefined, searchQuery: string): boolean {
  if (!searchQuery) return true;
  return `${title}\n${notes ?? ""}`.toLowerCase().includes(searchQuery);
}

function groupTaskOccurrences(occurrences: ApiTaskOccurrence[]): ApiTaskOccurrence[][] {
  const groups = new Map<string, ApiTaskOccurrence[]>();
  for (const occurrence of occurrences) {
    const group = groups.get(occurrence.id);
    if (group) group.push(occurrence);
    else groups.set(occurrence.id, [occurrence]);
  }
  return [...groups.values()];
}

function groupTaskCompletions(completions: ApiTaskCompletion[]): ApiTaskCompletion[][] {
  const groups = new Map<string, ApiTaskCompletion[]>();
  for (const completion of completions) {
    const group = groups.get(completion.taskId);
    if (group) group.push(completion);
    else groups.set(completion.taskId, [completion]);
  }
  return [...groups.values()];
}

function taskOccurrencesForPeriod(
  tasks: ApiTask[],
  completions: ApiTaskCompletion[],
  period: TaskPeriodView,
  today: string,
): ApiTaskOccurrence[] {
  const { start, end } = taskPeriodDateRange(period, today);
  const completionsByOccurrence = new Map(completions.map((completion) => [
    `${completion.taskId}:${completion.occurrenceDate}`,
    completion,
  ]));
  const occurrences: ApiTaskOccurrence[] = [];
  for (const task of tasks) {
    if (!task.enabled) continue;
    let occurrenceDate = nextTaskOccurrenceDate(task, start);
    while (occurrenceDate && occurrenceDate <= end) {
      const completion = completionsByOccurrence.get(`${task.id}:${occurrenceDate}`);
      occurrences.push({
        ...task,
        occurrenceDate,
        completed: completion !== undefined,
        completedAt: completion?.completedAt ?? null,
      });
      occurrenceDate = nextTaskOccurrenceDate(task, occurrenceDate, false);
    }
  }
  return occurrences.sort((left, right) => left.occurrenceDate.localeCompare(right.occurrenceDate)
    || left.reminderTime.localeCompare(right.reminderTime)
    || left.title.localeCompare(right.title));
}

export default function TasksPage() {
  const { t, formatDateOnly } = useI18n();
  const settingsQuery = useSettings();
  const today = useZonedToday(settingsQuery.data?.timezone ?? DEFAULT_SETTINGS.timezone);
  const tasksQuery = useTasks();
  const todayQuery = useTodayTasks();
  const completionsQuery = useTaskCompletions();
  useRouteReady(settingsQuery.isPending || tasksQuery.isPending || todayQuery.isPending || completionsQuery.isPending);
  const createTask = useCreateTask();
  const updateTask = useUpdateTask();
  const deleteTask = useDeleteTask();
  const setCompleted = useSetTaskCompleted();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<ApiTask | ApiTaskOccurrence | null>(null);
  const [activeView, setActiveView] = useState<TaskListView>("todo");
  const [timeRange, setTimeRange] = useState<TaskTimeRange>("today");
  const [searchQuery, setSearchQuery] = useState("");
  const [now, setNow] = useState(() => Date.now());
  const normalizedSearchQuery = searchQuery.trim().toLowerCase();
  const todayTasks = todayQuery.data ?? EMPTY_TODAY_TASKS;
  const todayOccurrencesByTaskId = useMemo(() => new Map(todayTasks.map((task) => [task.id, task])), [todayTasks]);
  const incomplete = useMemo(() => todayTasks.filter((task) => !task.completed), [todayTasks]);
  const periodView = activeView === "todo" ? TASK_PERIOD_VIEWS.find(({ value }) => value === timeRange)?.value : undefined;
  const periodTasks = useMemo(() => periodView
    ? taskOccurrencesForPeriod(tasksQuery.data ?? [], completionsQuery.data ?? [], periodView, today)
    : [], [periodView, tasksQuery.data, completionsQuery.data, today]);
  const periodIncomplete = useMemo(() => periodTasks.filter((task) => !task.completed), [periodTasks]);
  const tasksById = useMemo(() => new Map((tasksQuery.data ?? []).map((task) => [task.id, task])), [tasksQuery.data]);
  const latestCompletionDateByTaskId = useMemo(() => {
    const dates = new Map<string, string>();
    for (const completion of completionsQuery.data ?? []) {
      const latestDate = dates.get(completion.taskId);
      if (latestDate === undefined || completion.occurrenceDate > latestDate) dates.set(completion.taskId, completion.occurrenceDate);
    }
    return dates;
  }, [completionsQuery.data]);
  const visibleTaskDefinitions = (tasksQuery.data ?? []).filter((task) => matchesTaskSearch(task.title, task.notes, normalizedSearchQuery));
  const todoOccurrences = (timeRange === "today" ? incomplete : periodIncomplete)
    .filter((task) => matchesTaskSearch(task.title, task.notes, normalizedSearchQuery));
  const visibleCompletions = (completionsQuery.data ?? []).filter((completion) =>
    taskCompletionIsInTimeRange(completion, timeRange, today)
      && matchesTaskSearch(completion.title, tasksById.get(completion.taskId)?.notes, normalizedSearchQuery));
  const groupedTodoOccurrences = groupTaskOccurrences(todoOccurrences);
  const groupedCompletions = groupTaskCompletions(visibleCompletions);
  const todoEmptyText = normalizedSearchQuery
    ? t("tasks.noSearchResults")
    : timeRange === "today"
      ? t("tasks.noIncompleteToday")
      : timeRange === "all"
        ? t("tasks.noTasks")
        : t("tasks.noIncompletePeriod");
  const completionEmptyText = normalizedSearchQuery
    ? t("tasks.noSearchResults")
    : timeRange === "today"
      ? t("tasks.noCompletedToday")
      : timeRange === "all"
        ? t("tasks.noCompletionHistory")
        : t("tasks.noCompletedPeriod");
  const todoLoading = timeRange === "today"
    ? todayQuery.isPending
    : timeRange === "all"
      ? tasksQuery.isPending
      : tasksQuery.isPending || completionsQuery.isPending;
  const completedLoading = completionsQuery.isPending || tasksQuery.isPending;

  useEffect(() => {
    if (activeView !== "todo" || !periodView) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, [activeView, periodView]);

  const openCreate = () => {
    setEditingTask(null);
    setDialogOpen(true);
  };

  const openEdit = (task: ApiTask | ApiTaskOccurrence) => {
    setEditingTask(task);
    setDialogOpen(true);
  };

  const saveTask = async (body: TaskCreateBody) => {
    try {
      if (editingTask) {
        await updateTask.mutateAsync({ id: editingTask.id, body });
        toast.success(t("tasks.updated"));
      } else {
        await createTask.mutateAsync(body);
        toast.success(t("tasks.created"));
      }
      setDialogOpen(false);
    } catch {
      toast.error(t("tasks.saveFailed"));
    }
  };

  const removeTask = async (task: ApiTask) => {
    if (!window.confirm(t("tasks.deleteConfirm", { title: task.title }))) return;
    try {
      await deleteTask.mutateAsync(task.id);
      toast.success(t("tasks.deleted"));
    } catch {
      toast.error(t("tasks.deleteFailed"));
    }
  };

  const toggleCompleted = async (id: string, occurrenceDate: string, next: boolean) => {
    try {
      await setCompleted.mutateAsync({ id, occurrenceDate, completed: next });
    } catch {
      toast.error(t("tasks.completionFailed"));
    }
  };

  const renderOccurrence = (task: ApiTaskOccurrence) => {
    const canCompleteInList = task.occurrenceDate <= taskLocalDate(new Date(), task.timezone);
    return (
      <TaskListCard
        key={`${task.id}:${task.occurrenceDate}`}
        task={task}
        occurrence={task}
        busy={canCompleteInList && setCompleted.isPending && setCompleted.variables?.id === task.id && setCompleted.variables?.occurrenceDate === task.occurrenceDate}
        {...(canCompleteInList ? { onCompletedChange: (next: boolean) => void toggleCompleted(task.id, task.occurrenceDate, next) } : {})}
        onEdit={() => openEdit(task)}
      />
    );
  };

  const renderCompletion = (completion: ApiTaskCompletion) => {
    const task = tasksById.get(completion.taskId);
    return (
      <article key={completion.id} className="rounded-xl border border-border bg-card p-4 shadow-card">
        <h3 className="font-medium text-foreground">{completion.title}</h3>
        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
          <span>{formatDateOnly(completion.occurrenceDate)}</span>
          <span>{t("tasks.completedAt", { time: new Date(completion.completedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) })}</span>
        </div>
        {task && task.subtasks.length > 0 ? (
          <TaskSubtaskChecklist task={task} occurrenceDate={completion.occurrenceDate} disabled />
        ) : null}
      </article>
    );
  };

  const error = settingsQuery.error ?? tasksQuery.error ?? todayQuery.error ?? completionsQuery.error;
  return (
    <div className="app-page bg-background">
      <Header />
      <main className="app-main mx-auto max-w-7xl">
        <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-2xl font-semibold text-foreground">{t("tasks.pageTitle")}</h1>
            <p className="mt-1 text-sm text-muted-foreground">{t("tasks.pageDescription")}</p>
          </div>
          <Button className="gap-2 self-start sm:self-auto" onClick={openCreate}>
            <Plus className="h-4 w-4" />{t("tasks.addTask")}
          </Button>
        </div>

        <div className="mb-6 grid gap-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="grid gap-2">
              <span className="text-sm font-medium text-muted-foreground">{t("tasks.viewLabel")}</span>
              <div role="group" aria-label={t("tasks.viewLabel")} className="inline-flex w-fit rounded-lg bg-muted p-1">
                <Button type="button" size="sm" variant={activeView === "todo" ? "default" : "ghost"} aria-pressed={activeView === "todo"} onClick={() => setActiveView("todo")}>
                  {t("tasks.viewTodos")}
                </Button>
                <Button type="button" size="sm" variant={activeView === "completed" ? "default" : "ghost"} aria-pressed={activeView === "completed"} onClick={() => setActiveView("completed")}>
                  {t("tasks.viewCompletionHistory")}
                </Button>
              </div>
            </div>
            <div className="grid gap-2 sm:justify-self-end">
              <span className="text-sm font-medium text-muted-foreground">{t("tasks.timeRange")}</span>
              <div role="group" aria-label={t("tasks.timeRange")} className="flex w-fit max-w-full flex-wrap gap-1 rounded-lg bg-muted p-1">
                {TASK_TIME_RANGES.map(({ value, label }) => (
                  <Button key={value} type="button" size="sm" variant={timeRange === value ? "default" : "ghost"} aria-pressed={timeRange === value} onClick={() => setTimeRange(value)}>
                    {t(label)}
                  </Button>
                ))}
              </div>
            </div>
          </div>
          <div className="relative w-full">
            <Search aria-hidden="true" className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              name="task-search"
              type="search"
              enterKeyHint="search"
              placeholder={t("tasks.searchPlaceholder")}
              aria-label={t("tasks.searchPlaceholder")}
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              className="h-11 border-border bg-secondary pl-10"
            />
          </div>
        </div>

        {error ? (
          <QueryErrorState error={error} onRetry={() => Promise.all([settingsQuery.refetch(), tasksQuery.refetch(), todayQuery.refetch(), completionsQuery.refetch()])} />
        ) : (
          <div className="rounded-xl border border-border bg-card p-4 shadow-card sm:p-6 [--task-overdue-opacity:0.06]">
            {activeView === "todo" && timeRange === "all" ? (
              <div className="grid gap-3">
                {tasksQuery.isPending ? <TaskLoading /> : null}
                {visibleTaskDefinitions.map((task) => {
                  const todayOccurrence = todayOccurrencesByTaskId.get(task.id);
                  const completedOccurrenceDate = latestCompletionDateByTaskId.get(task.id);
                  return <TaskListCard key={task.id} task={task} {...(todayOccurrence ? { todayOccurrence } : {})} {...(completedOccurrenceDate ? { completedOccurrenceDate } : {})} onEdit={() => openEdit(task)} onDelete={() => void removeTask(task)} />;
                })}
                {!tasksQuery.isPending && visibleTaskDefinitions.length === 0 ? <EmptyState text={todoEmptyText} /> : null}
              </div>
            ) : null}

            {activeView === "todo" && timeRange !== "all" ? (
              <div>
                {todoLoading ? <TaskLoading /> : (
                  <TaskSection title={t("tasks.incompleteCount", { count: groupedTodoOccurrences.length })} icon={<Circle className="h-5 w-5" />} empty={todoEmptyText}>
                    {groupedTodoOccurrences.map((group) => {
                      const first = group[0];
                      if (!first) return null;
                      if (group.length === 1) return renderOccurrence(first);
                      const overdue = now > Date.parse(taskScheduleOccurrence(first, first.occurrenceDate).scheduledInstantUtc);
                      return (
                        <TaskOccurrenceGroup
                          key={first.id}
                          title={first.title}
                          summary={`${first.reminderTime} · ${t("tasks.incompleteCount", { count: group.length })}`}
                          overdue={overdue}
                        >
                          {group.map(renderOccurrence)}
                        </TaskOccurrenceGroup>
                      );
                    })}
                  </TaskSection>
                )}
              </div>
            ) : null}

            {activeView === "completed" ? (
              <div className="grid gap-3">
                {completedLoading ? <TaskLoading /> : null}
                {groupedCompletions.map((group) => {
                  const first = group[0];
                  if (!first) return null;
                  if (group.length === 1) return renderCompletion(first);
                  return (
                    <TaskOccurrenceGroup key={first.taskId} title={first.title} summary={t("tasks.completedCount", { count: group.length })}>
                      {group.map(renderCompletion)}
                    </TaskOccurrenceGroup>
                  );
                })}
                {!completedLoading && visibleCompletions.length === 0 ? <EmptyState text={completionEmptyText} /> : null}
              </div>
            ) : null}
          </div>
        )}
      </main>
      <Suspense fallback={null}>
        <TaskFormDialog
          open={dialogOpen}
        onOpenChange={setDialogOpen}
        task={editingTask}
        submitting={createTask.isPending || updateTask.isPending}
          onSubmit={saveTask}
        />
      </Suspense>
    </div>
  );
}

function TaskOccurrenceGroup({ title, summary, overdue = false, children }: { title: string; summary: string; overdue?: boolean; children: ReactNode }) {
  const { t } = useI18n();
  return (
    <details className={cn("group rounded-xl border border-border bg-card shadow-card", overdue && "border-task-overdue/45 task-overdue-surface")}>
      <summary className="flex cursor-pointer list-none items-center gap-3 p-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
        <ChevronDown aria-hidden="true" className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" />
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-2">
            <span className="font-medium text-foreground">{title}</span>
            {overdue ? <span className="rounded-full border border-task-overdue/45 bg-task-overdue/10 px-2 py-0.5 text-xs font-medium text-task-overdue-foreground">{t("tasks.scheduledTimePassed")}</span> : null}
          </span>
          <span className="mt-1 block text-sm text-muted-foreground">{summary}</span>
        </span>
      </summary>
      <div className="grid gap-2 border-t border-border p-3">{children}</div>
    </details>
  );
}

function TaskSection({ title, icon, empty, children }: { title: string; icon: ReactNode; empty: string; children: ReactNode }) {
  const hasChildren = Array.isArray(children) ? children.length > 0 : Boolean(children);
  return (
    <section>
      <h2 className="mb-3 flex items-center gap-2 text-lg font-semibold text-foreground">{icon}{title}</h2>
      <div className="grid gap-3">{hasChildren ? children : <EmptyState text={empty} />}</div>
    </section>
  );
}

function EmptyState({ text }: { text: string }) {
  return <div className="rounded-xl border border-dashed border-border bg-card/40 px-4 py-10 text-center text-sm text-muted-foreground">{text}</div>;
}

function TaskLoading() {
  const { t } = useI18n();
  return (
    <div className="grid gap-3" aria-label={t("common.loading")}>
      {[0, 1, 2].map((item) => <div key={item} className="h-24 animate-pulse rounded-xl border border-border bg-muted/40" />)}
    </div>
  );
}
