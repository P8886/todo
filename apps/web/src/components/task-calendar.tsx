import { lazy, Suspense, useMemo, useState } from 'react';
import type { ApiTask, ApiTaskCompletion, ApiTaskOccurrence, TaskCreateBody } from '@renewlet/shared/schemas/tasks';
import { isTaskOccurrenceOnDate } from '@renewlet/shared/tasks';
import { Button } from '@/components/ui/button';
import { ChevronLeft, ChevronRight, CalendarDays } from 'lucide-react';
import { TaskListCard } from '@/components/task-list-card';
import { toast } from '@/components/ui/sonner';
import { useMediaQuery } from '@/hooks/use-media-query';
import { useTaskCompletions, useTasks, useUpdateTask } from '@/hooks/use-tasks';
import { format, eachDayOfInterval, isSameMonth, isToday, addMonths, subMonths, setMonth, setYear, startOfMonth, endOfMonth, startOfWeek, endOfWeek } from 'date-fns';
import { cn } from '@/lib/utils';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { MobileBottomDrawerContent, MobileDrawerRoot } from '@/components/ui/mobile-drawer';
import { useI18n } from '@/i18n/I18nProvider';
const TaskFormDialog = lazy(() => import('@/components/task-form-dialog').then((module) => ({ default: module.TaskFormDialog })));
const WEEKDAY_REFERENCE_DATES = [
  new Date(2024, 0, 1),
  new Date(2024, 0, 2),
  new Date(2024, 0, 3),
  new Date(2024, 0, 4),
  new Date(2024, 0, 5),
  new Date(2024, 0, 6),
  new Date(2024, 0, 7),
] as const;

const EMPTY_TASKS: ApiTask[] = [];
const EMPTY_TASK_COMPLETIONS: ApiTaskCompletion[] = [];

export function TaskCalendar({ currentMonth, onCurrentMonthChange }: { currentMonth: Date; onCurrentMonthChange: (month: Date) => void }) {
  const { t, formatDateTime } = useI18n();
  const isMobileCalendar = useMediaQuery("(max-width: 639px)");
  const tasksQuery = useTasks();
  const taskCompletionsQuery = useTaskCompletions();
  const updateTask = useUpdateTask();
  const tasks = tasksQuery.data ?? EMPTY_TASKS;
  const taskCompletions = taskCompletionsQuery.data ?? EMPTY_TASK_COMPLETIONS;
  const [dayListOpen, setDayListOpen] = useState(false);
  const [selectedDay, setSelectedDay] = useState<{ date: Date; tasks: ApiTaskOccurrence[] } | null>(null);
  const [taskDialogOpen, setTaskDialogOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<ApiTask | ApiTaskOccurrence | null>(null);
  const [yearPickerOpen, setYearPickerOpen] = useState(false);
  const [monthPickerOpen, setMonthPickerOpen] = useState(false);
  const [yearRangeStart, setYearRangeStart] = useState(() => Math.floor(new Date().getFullYear() / 12) * 12);
  const monthLabels = useMemo(
    () => Array.from({ length: 12 }, (_, index) => formatDateTime(new Date(2024, index, 1), { month: "long" })),
    [formatDateTime],
  );
  const weekdayLabels = useMemo(
    () => WEEKDAY_REFERENCE_DATES.map((date) => formatDateTime(date, { weekday: "short" })),
    [formatDateTime],
  );

  const calendarDays = useMemo(() => eachDayOfInterval({
    start: startOfWeek(startOfMonth(currentMonth), { weekStartsOn: 1 }),
    end: endOfWeek(endOfMonth(currentMonth), { weekStartsOn: 1 }),
  }), [currentMonth]);
  const taskOccurrencesByDate = useMemo(() => {
    const completionByOccurrence = new Map<string, ApiTaskCompletion>();
    for (const completion of taskCompletions) {
      completionByOccurrence.set(`${completion.taskId}:${completion.occurrenceDate}`, completion);
    }
    const map = new Map<string, ApiTaskOccurrence[]>();

    for (const day of calendarDays) {
      const dateKey = format(day, 'yyyy-MM-dd');
      const occurrences = tasks
        .filter((task) => task.enabled && task.showInCalendar && isTaskOccurrenceOnDate(task, dateKey))
        .map((task) => {
          const completion = completionByOccurrence.get(`${task.id}:${dateKey}`);
          return {
            ...task,
            occurrenceDate: dateKey,
            completed: completion !== undefined,
            completedAt: completion?.completedAt ?? null,
          };
        })
        .sort((left, right) => left.reminderTime.localeCompare(right.reminderTime));

      if (occurrences.length > 0) map.set(dateKey, occurrences);
    }

    return map;
  }, [calendarDays, tasks, taskCompletions]);

  const monthlySummary = useMemo(() => ({ taskOccurrencesCount: calendarDays
    .filter((day) => isSameMonth(day, currentMonth))
    .reduce((count, day) => count + (taskOccurrencesByDate.get(format(day, 'yyyy-MM-dd'))?.length ?? 0), 0)
  }), [calendarDays, currentMonth, taskOccurrencesByDate]);
  const monthlyTaskAgendaGroups = useMemo(() => {
    return calendarDays
      .filter((day) => isSameMonth(day, currentMonth))
      .map((day) => {
        const dateKey = format(day, 'yyyy-MM-dd');
        return { date: day, dateKey, tasks: taskOccurrencesByDate.get(dateKey) ?? [] };
      })
      .filter((group) => group.tasks.length > 0);
  }, [calendarDays, currentMonth, taskOccurrencesByDate]);

  const goToPreviousMonth = () => onCurrentMonthChange(subMonths(currentMonth, 1));
  const goToNextMonth = () => onCurrentMonthChange(addMonths(currentMonth, 1));
  const goToToday = () => onCurrentMonthChange(new Date());

  const handleShowDayList = (date: Date, tasks: ApiTaskOccurrence[]) => {
    setSelectedDay({ date, tasks });
    setDayListOpen(true);
  };
  const handleEditTask = (task: ApiTask | ApiTaskOccurrence) => {
    setDayListOpen(false);
    setEditingTask(task);
    setTaskDialogOpen(true);
  };

  const handleTaskDialogOpenChange = (open: boolean) => {
    setTaskDialogOpen(open);
    if (!open) setEditingTask(null);
  };

  const handleSaveTask = async (body: TaskCreateBody) => {
    if (!editingTask) return;
    try {
      await updateTask.mutateAsync({ id: editingTask.id, body });
      toast.success(t("tasks.updated"));
      handleTaskDialogOpenChange(false);
    } catch {
      toast.error(t("tasks.saveFailed"));
    }
  };

  return (
    <>
      <div className="min-w-0 rounded-xl border border-border bg-card p-4 shadow-card sm:p-6">
        {/* 顶部栏 */}
        <div className="mb-5 flex flex-col gap-3 sm:mb-6 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2">
            <CalendarDays className="h-5 w-5 text-primary" />
            <h3 className="text-lg font-semibold text-foreground">{t("calendar.title")}</h3>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 sm:justify-end">
            <Button
              variant="ghost"
              size="sm"
              onClick={goToToday}
              className="text-xs text-muted-foreground hover:text-foreground"
            >
              {t("common.today")}
            </Button>
            <div className="flex items-center gap-1">
              <Button
                variant="ghost"
                size="icon"
                aria-label={t("calendar.previousMonth")}
                className="h-8 w-8"
                onClick={goToPreviousMonth}
              >
                <ChevronLeft className="h-4 w-4" />
              </Button>
              
              {/* 年份选择器 */}
              <Popover open={yearPickerOpen} onOpenChange={setYearPickerOpen}>
                <PopoverTrigger asChild>
                  <Button
                    variant="ghost"
                    className="h-8 px-2 text-sm font-medium hover:bg-secondary"
                  >
                    {formatDateTime(currentMonth, { year: "numeric" })}
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-70 p-3" align="center">
                  <div className="flex items-center justify-between mb-3">
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7"
                      onClick={() => setYearRangeStart(prev => prev - 12)}
                    >
                      <ChevronLeft className="h-4 w-4" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-7 text-xs text-primary hover:text-primary"
                      onClick={() => {
                        const today = new Date();
                        onCurrentMonthChange(today);
                        setYearRangeStart(Math.floor(today.getFullYear() / 12) * 12);
                        setYearPickerOpen(false);
                      }}
                    >
                      {t("common.today")}
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7"
                      onClick={() => setYearRangeStart(prev => prev + 12)}
                    >
                      <ChevronRight className="h-4 w-4" />
                    </Button>
                  </div>
                  <div className="grid grid-cols-4 gap-2">
                    {Array.from({ length: 12 }, (_, i) => {
                      const year = yearRangeStart + i;
                      const isSelected = year === currentMonth.getFullYear();
                      const isCurrent = year === new Date().getFullYear();
                      return (
                        <button
                          key={year}
                          onClick={() => {
                            onCurrentMonthChange(setYear(currentMonth, year));
                            setYearPickerOpen(false);
                          }}
                          className={cn(
                            "h-9 rounded-lg text-sm font-medium transition-all",
                            isSelected 
                              ? "bg-primary text-primary-foreground" 
                              : isCurrent
                                ? "bg-accent text-accent-foreground hover:bg-accent/80"
                                : "hover:bg-secondary text-foreground"
                          )}
                        >
                          {year}
                        </button>
                      );
                    })}
                  </div>
                </PopoverContent>
              </Popover>
              
              {/* 月份选择器 */}
              <Popover open={monthPickerOpen} onOpenChange={setMonthPickerOpen}>
                <PopoverTrigger asChild>
                  <Button
                    variant="ghost"
                    className="h-8 px-2 text-sm font-medium hover:bg-secondary"
                  >
                    {formatDateTime(currentMonth, { month: "long" })}
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-60 p-3" align="center">
                  <div className="flex items-center justify-center mb-3">
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-7 text-xs text-primary hover:text-primary"
                      onClick={() => {
                        onCurrentMonthChange(new Date());
                        setMonthPickerOpen(false);
                      }}
                    >
                      {t("common.today")}
                    </Button>
                  </div>
                  <div className="grid grid-cols-4 gap-2">
                    {monthLabels.map((month, index) => {
                      const isSelected = index === currentMonth.getMonth();
                      const isCurrent = index === new Date().getMonth() && 
                                       currentMonth.getFullYear() === new Date().getFullYear();
                      return (
                        <button
                          key={month}
                          onClick={() => {
                            onCurrentMonthChange(setMonth(currentMonth, index));
                            setMonthPickerOpen(false);
                          }}
                          className={cn(
                            "h-9 rounded-lg text-sm font-medium transition-all",
                            isSelected 
                              ? "bg-primary text-primary-foreground" 
                              : isCurrent
                                ? "bg-accent text-accent-foreground hover:bg-accent/80"
                                : "hover:bg-secondary text-foreground"
                          )}
                        >
                          {month}
                        </button>
                      );
                    })}
                  </div>
                </PopoverContent>
              </Popover>
              
              <Button
                variant="ghost"
                size="icon"
                aria-label={t("calendar.nextMonth")}
                className="h-8 w-8"
                onClick={goToNextMonth}
              >
                <ChevronRight className="h-4 w-4" />
              </Button>
            </div>
          </div>
        </div>

        {/* 星期标题 */}
        <div className="mb-2 grid grid-cols-7">
          {weekdayLabels.map((day) => (
            <div
              key={day}
              className="py-2 text-center text-[11px] font-medium text-muted-foreground sm:text-xs"
            >
              {day}
            </div>
          ))}
        </div>

        {isMobileCalendar ? (
          <>
            {/* 移动端月历概览：只展示事件指示，完整信息放到下方列表。 */}
            <div className="grid min-w-0 grid-cols-7 gap-1">
              {calendarDays.map((day) => {
                const dateKey = format(day, 'yyyy-MM-dd');
                const dayTasks = taskOccurrencesByDate.get(dateKey) ?? [];
                const isCurrentMonth = isSameMonth(day, currentMonth);
                const isDayToday = isToday(day);
                const dayLabel = formatDateTime(day, { month: "short", day: "numeric" });
                const dayEventCount = dayTasks.length;
                const hasEvents = dayEventCount > 0;
                const dayContent = (
                  <>
                    <span
                      className={cn(
                        "flex h-7 w-7 items-center justify-center rounded-full text-xs font-medium",
                        isDayToday && "bg-primary text-primary-foreground font-semibold",
                        !isDayToday && isCurrentMonth && "text-foreground",
                        !isDayToday && !isCurrentMonth && "text-muted-foreground/45",
                      )}
                    >
                      {format(day, 'd')}
                    </span>
                    <span className="flex h-4 items-center justify-center gap-1">
                      {hasEvents ? <span className={cn("h-1.5 w-1.5 rounded-full", "bg-amber-500")} aria-hidden="true" /> : null}
                    </span>
                  </>
                );

                if (!hasEvents) {
                  return (
                    <div
                      key={dateKey}
                      className={cn(
                        "flex min-h-11 flex-col items-center justify-center rounded-lg transition-colors",
                        isCurrentMonth ? "bg-secondary/30" : "bg-muted/20",
                      )}
                    >
                      {dayContent}
                    </div>
                  );
                }

                return (
                  <button
                    key={dateKey}
                    type="button"
                    aria-label={t("calendar.dayRenewalCount", { date: dayLabel, count: dayEventCount })}
                    onClick={() => handleShowDayList(day, dayTasks)}
                    className={cn(
                      "flex min-h-11 flex-col items-center justify-center rounded-lg border border-border bg-secondary/40 transition-colors hover:border-primary/40 hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
                      !isCurrentMonth && "bg-muted/30",
                    )}
                  >
                    {dayContent}
                  </button>
                );
              })}
            </div>

              <div className="mt-5 min-w-0 max-w-full border-t border-border pt-4" data-testid="calendar-mobile-task-agenda">
                <div className="mb-3 flex min-w-0 items-center justify-between gap-3">
                  <h4 className="min-w-0 truncate text-sm font-semibold text-foreground">{t("calendar.taskReminders")}</h4>
                  <span className="shrink-0 text-xs text-muted-foreground">{monthlySummary.taskOccurrencesCount}</span>
                </div>
                {monthlyTaskAgendaGroups.length > 0 ? (
                <div className="grid min-w-0 max-w-full grid-cols-1 gap-4">
                  {monthlyTaskAgendaGroups.map((group) => (
                    <section key={group.dateKey} className="grid min-w-0 max-w-full grid-cols-1 gap-2">
                      <div className="flex min-w-0 items-center justify-between gap-3 text-xs">
                        <span className="min-w-0 truncate font-medium text-muted-foreground">
                          {formatDateTime(group.date, { month: "short", day: "numeric", weekday: "short" })}
                        </span>
                        <span className="shrink-0 text-amber-600 dark:text-amber-300">{group.tasks.length}</span>
                      </div>
                      <div className="grid min-w-0 max-w-full grid-cols-1 gap-2">
                        {group.tasks.map((task) => (
                          <TaskListCard
                            key={`${task.id}:${task.occurrenceDate}`}
                            task={task}
                            occurrence={task}
                            onEdit={() => handleEditTask(task)}
                          />
                        ))}
                      </div>
                    </section>
                  ))}
                </div>
                ) : (
                  <div className="flex min-h-32 flex-col items-center justify-center rounded-lg border border-dashed border-border bg-secondary/30 px-4 text-center">
                    <CalendarDays className="mb-3 h-6 w-6 text-muted-foreground" />
                    <p className="text-sm text-muted-foreground">{t("calendar.mobileTaskAgendaEmpty")}</p>
                  </div>
                )}
              </div>
          </>
        ) : (
          /* 日历网格 */
          <div className="grid grid-cols-7 gap-px overflow-hidden rounded-lg bg-border/50">
            {calendarDays.map((day) => {
              const dateKey = format(day, 'yyyy-MM-dd');
              const dayTasks = taskOccurrencesByDate.get(dateKey) ?? [];
              const isCurrentMonth = isSameMonth(day, currentMonth);
              const isDayToday = isToday(day);

              return (
                <div
                  key={dateKey}
                  className={cn(
                    "min-h-20 bg-card p-1.5 transition-colors",
                    !isCurrentMonth && "bg-muted/30"
                  )}
                >
                  {/* 日期数字 */}
                  <div className="mb-1 flex justify-end">
                    <span
                      className={cn(
                        "flex h-6 w-6 items-center justify-center rounded-full text-xs",
                        isDayToday && "bg-primary text-primary-foreground font-semibold",
                        !isDayToday && isCurrentMonth && "text-foreground",
                        !isDayToday && !isCurrentMonth && "text-muted-foreground/50"
                      )}
                    >
                      {format(day, 'd')}
                    </span>
                  </div>

                  {/* 日历事件 */}
                  <div className="grid gap-0.5">
                    <TooltipProvider delayDuration={200}>
                      {dayTasks.slice(0, 2).map((task) => (
                        <Tooltip key={`${task.id}:${task.occurrenceDate}`}>
                          <TooltipTrigger asChild>
                            <button
                              type="button"
                              aria-label={`${task.title} ${task.reminderTime}`}
                              onClick={() => handleEditTask(task)}
                              className="flex w-full min-w-0 items-center gap-1 truncate rounded border border-amber-500/25 bg-amber-500/10 px-1.5 py-0.5 text-left text-xs text-foreground transition-colors hover:bg-amber-500/15"
                            >
                              <span className="shrink-0 text-[10px] text-muted-foreground">{task.reminderTime}</span>
                              <span className={cn("min-w-0 truncate", task.completed && "text-muted-foreground line-through")}>{task.title}</span>
                            </button>
                          </TooltipTrigger>
                          <TooltipContent side="top" className="text-xs">
                            <p className="font-medium">{task.title}</p>
                            <p className="text-muted-foreground">{task.reminderTime}</p>
                          </TooltipContent>
                        </Tooltip>
                      ))}
                      {(dayTasks.length > 2) && (
                        <button
                          onClick={() => handleShowDayList(day, dayTasks)}
                          className="w-full cursor-pointer text-center text-xs text-primary hover:text-primary-glow hover:underline"
                        >
                          {t("calendar.more", { count: Math.max(0, dayTasks.length - 2) })}
                        </button>
                      )}
                    </TooltipProvider>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        <div className="mt-6 flex items-center justify-between border-t border-border pt-4 text-sm">
          <span className="text-muted-foreground">{t("calendar.taskReminders")}</span>
          <span>{monthlySummary.taskOccurrencesCount}</span>
        </div>
      </div>
      {isMobileCalendar ? (
        <MobileDrawerRoot open={dayListOpen} onOpenChange={setDayListOpen}>
          <MobileBottomDrawerContent closeLabel={t("common.close")} title={selectedDay ? formatDateTime(selectedDay.date, { month: "long", day: "numeric" }) : t("calendar.taskReminders")} description={t("calendar.taskReminders")}>
            <div className="grid gap-2 overflow-y-auto p-4">{selectedDay?.tasks.map((task) => <TaskListCard key={`${task.id}:${task.occurrenceDate}`} task={task} occurrence={task} onEdit={() => handleEditTask(task)} />)}</div>
          </MobileBottomDrawerContent>
        </MobileDrawerRoot>
      ) : (
        <Dialog open={dayListOpen} onOpenChange={setDayListOpen}>
          <DialogContent>
            <DialogHeader><DialogTitle>{selectedDay ? formatDateTime(selectedDay.date, { month: "long", day: "numeric" }) : t("calendar.taskReminders")}</DialogTitle><DialogDescription>{t("calendar.taskReminders")}</DialogDescription></DialogHeader>
            <div className="grid gap-2">{selectedDay?.tasks.map((task) => <TaskListCard key={`${task.id}:${task.occurrenceDate}`} task={task} occurrence={task} onEdit={() => handleEditTask(task)} />)}</div>
          </DialogContent>
        </Dialog>
      )}
      <Suspense fallback={null}>
        <TaskFormDialog open={taskDialogOpen} onOpenChange={handleTaskDialogOpenChange} task={editingTask} submitting={updateTask.isPending} onSubmit={handleSaveTask} />
      </Suspense>
    </>
  );
}
