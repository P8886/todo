import { useMemo, useState, type ReactNode } from "react";
import { CheckCircle2, Circle, ListTodo, Plus } from "lucide-react";
import type { ApiTask, ApiTaskOccurrence, TaskCreateBody } from "@renewlet/shared/schemas/tasks";
import { Header } from "@/components/header";
import { TaskFormDialog } from "@/components/task-form-dialog";
import { TaskListCard } from "@/components/task-list-card";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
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
import { useI18n } from "@/i18n/I18nProvider";
import { useRouteReady } from "@/components/route-progress";

const EMPTY_TODAY_TASKS: ApiTaskOccurrence[] = [];

export default function TasksPage() {
  const { t, formatDateOnly } = useI18n();
  const tasksQuery = useTasks();
  const todayQuery = useTodayTasks();
  const completionsQuery = useTaskCompletions();
  useRouteReady(tasksQuery.isPending || todayQuery.isPending || completionsQuery.isPending);
  const createTask = useCreateTask();
  const updateTask = useUpdateTask();
  const deleteTask = useDeleteTask();
  const setCompleted = useSetTaskCompleted();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<ApiTask | null>(null);
  const todayTasks = todayQuery.data ?? EMPTY_TODAY_TASKS;
  const incomplete = useMemo(() => todayTasks.filter((task) => !task.completed), [todayTasks]);
  const completed = useMemo(() => todayTasks.filter((task) => task.completed), [todayTasks]);

  const openCreate = () => {
    setEditingTask(null);
    setDialogOpen(true);
  };

  const openEdit = (task: ApiTask) => {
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

  const error = tasksQuery.error ?? todayQuery.error ?? completionsQuery.error;
  return (
    <div className="app-page bg-background">
      <Header />
      <main className="app-main mx-auto max-w-5xl">
        <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-2xl font-semibold text-foreground">{t("tasks.pageTitle")}</h1>
            <p className="mt-1 text-sm text-muted-foreground">{t("tasks.pageDescription")}</p>
          </div>
          <Button className="gap-2 self-start sm:self-auto" onClick={openCreate}>
            <Plus className="h-4 w-4" />{t("tasks.addTask")}
          </Button>
        </div>

        {error ? (
          <QueryErrorState error={error} onRetry={() => Promise.all([tasksQuery.refetch(), todayQuery.refetch(), completionsQuery.refetch()])} />
        ) : (
          <Tabs defaultValue="today">
            <TabsList className="w-full justify-start overflow-x-auto sm:w-auto">
              <TabsTrigger value="today">{t("tasks.today")}</TabsTrigger>
              <TabsTrigger value="all">{t("tasks.all")}</TabsTrigger>
              <TabsTrigger value="completed">{t("tasks.completed")}</TabsTrigger>
            </TabsList>

            <TabsContent value="today" className="mt-6 grid gap-6">
              <TaskSection title={t("tasks.incompleteCount", { count: incomplete.length })} icon={<Circle className="h-5 w-5" />} empty={t("tasks.noIncompleteToday")}>
                {incomplete.map((task) => (
                  <TaskListCard
                    key={task.id}
                    task={task}
                    occurrence={task}
                    busy={setCompleted.isPending && setCompleted.variables?.id === task.id}
                    onCompletedChange={(next) => void toggleCompleted(task.id, task.occurrenceDate, next)}
                  />
                ))}
              </TaskSection>
              <TaskSection title={t("tasks.completedCount", { count: completed.length })} icon={<CheckCircle2 className="h-5 w-5" />} empty={t("tasks.noCompletedToday")}>
                {completed.map((task) => (
                  <TaskListCard
                    key={task.id}
                    task={task}
                    occurrence={task}
                    busy={setCompleted.isPending && setCompleted.variables?.id === task.id}
                    onCompletedChange={(next) => void toggleCompleted(task.id, task.occurrenceDate, next)}
                  />
                ))}
              </TaskSection>
            </TabsContent>

            <TabsContent value="all" className="mt-6 grid gap-3">
              {tasksQuery.isPending ? <TaskLoading /> : null}
              {tasksQuery.data?.map((task) => (
                <TaskListCard key={task.id} task={task} onEdit={() => openEdit(task)} onDelete={() => void removeTask(task)} />
              ))}
              {!tasksQuery.isPending && tasksQuery.data?.length === 0 ? <EmptyState text={t("tasks.noTasks")} /> : null}
            </TabsContent>

            <TabsContent value="completed" className="mt-6 grid gap-3">
              {completionsQuery.isPending ? <TaskLoading /> : null}
              {completionsQuery.data?.map((completion) => (
                <article key={completion.id} className="rounded-xl border border-border bg-card p-4 shadow-card">
                  <h3 className="font-medium text-foreground">{completion.title}</h3>
                  <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
                    <span>{formatDateOnly(completion.occurrenceDate)}</span>
                    <span>{t("tasks.completedAt", { time: new Date(completion.completedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) })}</span>
                  </div>
                </article>
              ))}
              {!completionsQuery.isPending && completionsQuery.data?.length === 0 ? <EmptyState text={t("tasks.noCompletionHistory")} /> : null}
            </TabsContent>
          </Tabs>
        )}
      </main>
      <TaskFormDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        task={editingTask}
        submitting={createTask.isPending || updateTask.isPending}
        onSubmit={saveTask}
      />
    </div>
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
  return (
    <div className="grid gap-3" aria-label="loading">
      {[0, 1, 2].map((item) => <div key={item} className="h-24 animate-pulse rounded-xl border border-border bg-muted/40" />)}
    </div>
  );
}
