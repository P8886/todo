import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import type { ApiTask, ApiTaskCompletion, ApiTaskOccurrence, TaskCreateBody } from '@renewlet/shared/schemas/tasks';
import { isTaskOccurrenceOnDate, taskScheduleOccurrence } from '@renewlet/shared/tasks';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Check, ChevronLeft, ChevronRight, CalendarDays } from 'lucide-react';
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
  const [selectedDay, setSelectedDay] = useState<Date | null>(null);
  const [showCompleted, setShowCompleted] = useState(true);
  const [now, setNow] = useState(() => Date.now());
  const desktopGridRef = useRef<HTMLDivElement>(null);
  const [calendarRowHeight, setCalendarRowHeight] = useState(120);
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

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const calendarDays = useMemo(() => eachDayOfInterval({
    start: startOfWeek(startOfMonth(currentMonth), { weekStartsOn: 1 }),
    end: endOfWeek(endOfMonth(currentMonth), { weekStartsOn: 1 }),
  }), [currentMonth]);
  const calendarWeekCount = calendarDays.length / 7;
  useEffect(() => {
    const grid = desktopGridRef.current;
    if (isMobileCalendar || !grid) return;
    const updateRowHeight = () => setCalendarRowHeight((grid.clientHeight - calendarWeekCount + 1) / calendarWeekCount);
    updateRowHeight();
    const observer = new ResizeObserver(updateRowHeight);
    observer.observe(grid);
    return () => observer.disconnect();
  }, [calendarWeekCount, isMobileCalendar]);
  // 每格为日期栏保留 34px，额外留出“更多”时再预留 18px；事项行连同间距占 24px。
  const previewCapacity = Math.min(3, Math.max(0, Math.floor((calendarRowHeight - 34) / 24)));
  const previewCapacityWithMore = Math.min(3, Math.max(0, Math.floor((calendarRowHeight - 52) / 24)));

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

  const monthlySummary = useMemo(() => {
    const monthTasks = calendarDays
      .filter((day) => isSameMonth(day, currentMonth))
      .flatMap((day) => taskOccurrencesByDate.get(format(day, 'yyyy-MM-dd')) ?? []);
    return {
      taskOccurrencesCount: monthTasks.length,
      completedCount: monthTasks.filter((task) => task.completed).length,
    };
  }, [calendarDays, currentMonth, taskOccurrencesByDate]);
  const selectedDayKey = selectedDay ? format(selectedDay, 'yyyy-MM-dd') : null;
  const selectedDayTasks = (selectedDayKey ? taskOccurrencesByDate.get(selectedDayKey) ?? [] : [])
    .filter((task) => showCompleted || !task.completed);
  const mobileAgendaGroups = useMemo(() => calendarDays
    .filter((day) => selectedDayKey ? format(day, 'yyyy-MM-dd') === selectedDayKey : isSameMonth(day, currentMonth))
    .map((day) => {
      const dateKey = format(day, 'yyyy-MM-dd');
      return { date: day, dateKey, tasks: (taskOccurrencesByDate.get(dateKey) ?? []).filter((task) => showCompleted || !task.completed) };
    })
    .filter((group) => group.tasks.length > 0), [calendarDays, currentMonth, selectedDayKey, showCompleted, taskOccurrencesByDate]);
  const mobileAgendaCount = mobileAgendaGroups.reduce((count, group) => count + group.tasks.length, 0);
  let mobileAgendaEmptyText = t(showCompleted ? "calendar.mobileTaskAgendaEmpty" : "calendar.monthPendingTasksEmpty");
  if (selectedDay) mobileAgendaEmptyText = t(showCompleted ? "calendar.dayTasksEmpty" : "calendar.dayPendingTasksEmpty");

  const handleMonthChange = (month: Date) => {
    onCurrentMonthChange(month);
    setSelectedDay(null);
  };
  const goToPreviousMonth = () => handleMonthChange(subMonths(currentMonth, 1));
  const goToNextMonth = () => handleMonthChange(addMonths(currentMonth, 1));
  const goToToday = () => handleMonthChange(new Date());

  const handleShowDayList = (date: Date) => {
    setSelectedDay(date);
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
      <div className="min-w-0 rounded-xl border border-border bg-card p-4 shadow-card sm:flex sm:min-h-0 sm:flex-1 sm:flex-col">
        {/* 顶部栏 */}
        <div className="mb-5 flex flex-col gap-3 sm:mb-3 sm:shrink-0 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2">
            <CalendarDays className="h-5 w-5 text-primary" />
            <h3 className="text-lg font-semibold text-foreground">{t("calendar.title")}</h3>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 sm:justify-end">
            <Button
              variant="ghost"
              size="sm"
              onClick={goToToday}
              className="h-8 border border-border px-3 text-xs text-muted-foreground hover:text-foreground"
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
                        handleMonthChange(today);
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
                            handleMonthChange(setYear(currentMonth, year));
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
                        handleMonthChange(new Date());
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
                            handleMonthChange(setMonth(currentMonth, index));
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

        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 sm:mb-2 sm:shrink-0">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground sm:gap-x-4 sm:text-xs">
            <span className="inline-flex items-center gap-1.5"><span aria-hidden="true" className="h-2.5 w-2.5 shrink-0 rounded-full task-calendar-pending task-calendar-legend-pending bg-task-pending" />{t("calendar.pendingTasks")}</span>
            <span className="inline-flex items-center gap-1.5"><span aria-hidden="true" className="h-2.5 w-2.5 shrink-0 rounded-full task-calendar-overdue task-calendar-legend-overdue bg-task-overdue" />{t("tasks.scheduledTimePassed")}</span>
            <span className="inline-flex items-center gap-1.5"><span aria-hidden="true" className="h-2.5 w-2.5 shrink-0 rounded-full task-calendar-completed task-calendar-legend-completed bg-muted-foreground" />{t("calendar.completedTasks")}</span>
          </div>
          <div className="flex items-center gap-2">
            <Label htmlFor="calendar-show-completed" className="text-[11px] font-normal text-muted-foreground sm:text-xs">{t("calendar.showCompleted")}</Label>
            <Switch id="calendar-show-completed" checked={showCompleted} onCheckedChange={setShowCompleted} />
          </div>
        </div>

        {/* 星期标题 */}
        <div className="mb-2 grid grid-cols-7 sm:mb-1 sm:shrink-0">
          {weekdayLabels.map((day) => (
            <div
              key={day}
              className="py-2 text-center text-[11px] font-medium text-muted-foreground sm:py-1 sm:text-xs"
            >
              {day}
            </div>
          ))}
        </div>

        {isMobileCalendar ? (
          <div className="grid min-w-0 grid-cols-7 gap-1" data-testid="calendar-month-grid">
            {calendarDays.map((day) => {
              const dateKey = format(day, 'yyyy-MM-dd');
              const dayTasks = (taskOccurrencesByDate.get(dateKey) ?? [])
                .filter((task) => showCompleted || !task.completed)
                .sort((left, right) => Number(left.completed) - Number(right.completed) || left.reminderTime.localeCompare(right.reminderTime));
              const isCurrentMonth = isSameMonth(day, currentMonth);
              const isDayToday = isToday(day);
              const selected = dateKey === selectedDayKey;
              const dayLabel = formatDateTime(day, { month: "short", day: "numeric" });
              return (
                <button
                  key={dateKey}
                  type="button"
                  aria-label={t("calendar.dayRenewalCount", { date: dayLabel, count: dayTasks.length })}
                  aria-pressed={selected}
                  onClick={() => setSelectedDay((current) => current && format(current, 'yyyy-MM-dd') === dateKey ? null : day)}
                  className={cn(
                    "flex min-h-16 min-w-0 cursor-pointer flex-col items-center justify-center rounded-md border border-transparent transition-colors hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    selected && "border-primary/60 bg-primary/10",
                    !isCurrentMonth && "opacity-60",
                  )}
                >
                  <span className={cn("flex h-7 w-7 items-center justify-center rounded-full text-sm font-semibold", isDayToday && "bg-primary font-semibold text-primary-foreground", !isDayToday && !isCurrentMonth && "text-muted-foreground")}>
                    {format(day, 'd')}
                  </span>
                  <span className="flex h-4 items-center justify-center gap-1" aria-hidden="true">
                    {dayTasks.slice(0, 3).map((task) => {
                      const overdue = !task.completed && now > Date.parse(taskScheduleOccurrence(task, task.occurrenceDate).scheduledInstantUtc);
                      return <span key={task.id} className={cn("h-1 w-1 rounded-full", task.completed && "bg-muted-foreground", overdue && "bg-task-overdue", !task.completed && !overdue && "bg-task-pending")} />;
                    })}
                  </span>
                </button>
              );
            })}
          </div>
        ) : (
          <div
            ref={desktopGridRef}
            className="grid min-h-0 flex-1 grid-cols-7 gap-px overflow-hidden rounded-lg border border-border/60 bg-border/60"
            style={{ gridTemplateRows: `repeat(${calendarWeekCount}, minmax(0, 1fr))`, minHeight: calendarWeekCount * 52 }}
            data-testid="calendar-month-grid"
          >
            {calendarDays.map((day) => {
              const dateKey = format(day, 'yyyy-MM-dd');
              const dayTasks = (taskOccurrencesByDate.get(dateKey) ?? [])
                .filter((task) => showCompleted || !task.completed)
                .sort((left, right) => Number(left.completed) - Number(right.completed) || left.reminderTime.localeCompare(right.reminderTime));
              const visibleTaskCount = dayTasks.length > previewCapacity ? previewCapacityWithMore : previewCapacity;
              const isCurrentMonth = isSameMonth(day, currentMonth);
              const isDayToday = isToday(day);
              const dayLabel = formatDateTime(day, { month: "short", day: "numeric" });
              return (
                <div key={dateKey} className={cn("min-h-0 min-w-0 bg-card p-1.5", !isCurrentMonth && "bg-background/70", isDayToday && "bg-linear-to-b from-primary/5 to-primary/5")}>
                  <div className="mb-1 flex items-center justify-between gap-1">
                    <button
                      type="button"
                      aria-label={t("calendar.dayRenewalCount", { date: dayLabel, count: dayTasks.length })}
                      onClick={() => handleShowDayList(day)}
                      className={cn("flex h-5 w-5 cursor-pointer items-center justify-center rounded-full text-sm font-semibold hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", isDayToday && "bg-primary font-semibold text-primary-foreground hover:bg-primary/90", !isDayToday && !isCurrentMonth && "text-muted-foreground/60")}
                    >
                      {format(day, 'd')}
                    </button>
                    {isDayToday ? <span className="text-[10px] text-primary">{t("common.today")}</span> : dayTasks.length > 0 ? <span className="text-[10px] text-muted-foreground">{t("calendar.dayTaskCount", { count: dayTasks.length })}</span> : null}
                  </div>
                  <div className="grid gap-0.5">
                    <TooltipProvider delayDuration={200}>
                      {dayTasks.slice(0, visibleTaskCount).map((task) => {
                        const overdue = !task.completed && now > Date.parse(taskScheduleOccurrence(task, task.occurrenceDate).scheduledInstantUtc);
                        let statusLabel = t("calendar.pendingTasks");
                        if (task.completed) statusLabel = t("calendar.completedTasks");
                        else if (overdue) statusLabel = t("tasks.scheduledTimePassed");
                        return (
                          <Tooltip key={`${task.id}:${task.occurrenceDate}`}>
                            <TooltipTrigger asChild>
                              <button
                                type="button"
                                aria-label={`${task.title} ${task.reminderTime} ${statusLabel}`}
                                onClick={() => handleEditTask(task)}
                                className={cn(
                                  "flex w-full min-w-0 cursor-pointer items-center gap-1 rounded border border-l-2 px-1.5 py-0.5 text-left text-[13px] leading-4 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                                  task.completed && "task-calendar-completed border-border border-l-muted-foreground/60 bg-secondary/40 text-muted-foreground",
                                  overdue && "task-calendar-overdue border-task-overdue/45 border-l-task-overdue/45 task-overdue-surface text-task-overdue-foreground",
                                  !task.completed && !overdue && "task-calendar-pending border-task-pending-border border-l-task-pending bg-task-pending-background text-task-pending-foreground",
                                  !overdue && "hover:brightness-110",
                                  !isCurrentMonth && !overdue && "opacity-65",
                                )}
                              >
                                <span className="shrink-0 text-[11px] tabular-nums opacity-80">{task.reminderTime}</span>
                                <span className="min-w-0 flex-1 truncate">{task.title}</span>
                                {task.completed ? <Check aria-hidden="true" className="h-3 w-3 shrink-0" /> : null}
                              </button>
                            </TooltipTrigger>
                            <TooltipContent side="top" className="text-xs">
                              <p className="font-medium">{task.title}</p>
                              <p className="text-muted-foreground">{task.reminderTime} · {statusLabel}</p>
                            </TooltipContent>
                          </Tooltip>
                        );
                      })}
                      {dayTasks.length > visibleTaskCount ? (
                        <button type="button" onClick={() => handleShowDayList(day)} className="w-full cursor-pointer px-1 text-left text-xs leading-4 text-primary hover:underline">
                          {t("calendar.moreTasks", { count: dayTasks.length - visibleTaskCount })}
                        </button>
                      ) : null}
                    </TooltipProvider>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        <div className="mt-5 flex flex-wrap items-center justify-between gap-2 pt-4 text-xs text-muted-foreground sm:mt-3 sm:shrink-0 sm:pt-3">
          <span>{t("calendar.monthTaskCount", { count: monthlySummary.taskOccurrencesCount })}<span aria-hidden="true" className="mx-2 text-border">/</span>{t("calendar.completedTaskCount", { count: monthlySummary.completedCount })}</span>
        </div>
        {isMobileCalendar ? (
          <div className="mt-4 min-w-0 border-t border-border pt-4" data-testid="calendar-mobile-task-agenda">
            <div className="mb-3 flex min-w-0 items-center justify-between gap-3">
              <h4 className="min-w-0 text-sm font-semibold">{selectedDay ? formatDateTime(selectedDay, { month: "long", day: "numeric", weekday: "short" }) : t("calendar.monthTaskAgendaTitle")}</h4>
              <span className="shrink-0 text-xs text-muted-foreground">{t("calendar.taskCount", { count: mobileAgendaCount })}</span>
            </div>
            <div className="grid min-w-0 gap-4">
              {mobileAgendaGroups.map((group) => (
                <section key={group.dateKey} className="grid min-w-0 gap-2">
                  {!selectedDay ? (
                    <div className="flex items-center justify-between gap-3 text-xs text-muted-foreground">
                      <span>{formatDateTime(group.date, { month: "short", day: "numeric", weekday: "short" })}</span>
                      <span>{t("calendar.taskCount", { count: group.tasks.length })}</span>
                    </div>
                  ) : null}
                  {group.tasks.map((task) => <TaskListCard key={`${task.id}:${task.occurrenceDate}`} task={task} occurrence={task} onEdit={() => handleEditTask(task)} />)}
                </section>
              ))}
              {mobileAgendaCount === 0 ? <p className="py-8 text-center text-sm text-muted-foreground">{mobileAgendaEmptyText}</p> : null}
            </div>
          </div>
        ) : null}
      </div>
      {isMobileCalendar ? (
        <MobileDrawerRoot open={dayListOpen} onOpenChange={setDayListOpen}>
          <MobileBottomDrawerContent closeLabel={t("common.close")} title={selectedDay ? formatDateTime(selectedDay, { month: "long", day: "numeric", weekday: "short" }) : t("calendar.taskReminders")} description={t("calendar.taskCount", { count: selectedDayTasks.length })}>
            <div className="grid gap-2 overflow-y-auto p-4">{selectedDayTasks.map((task) => <TaskListCard key={`${task.id}:${task.occurrenceDate}`} task={task} occurrence={task} onEdit={() => handleEditTask(task)} />)}</div>
          </MobileBottomDrawerContent>
        </MobileDrawerRoot>
      ) : (
        <Dialog open={dayListOpen} onOpenChange={setDayListOpen}>
          <DialogContent className="max-h-[85vh] overflow-y-auto" closeLabel={t("common.close")}>
            <DialogHeader><DialogTitle>{selectedDay ? formatDateTime(selectedDay, { month: "long", day: "numeric", weekday: "short" }) : t("calendar.taskReminders")}</DialogTitle><DialogDescription>{t("calendar.taskCount", { count: selectedDayTasks.length })}</DialogDescription></DialogHeader>
            <div className="grid gap-2">{selectedDayTasks.map((task) => <TaskListCard key={`${task.id}:${task.occurrenceDate}`} task={task} occurrence={task} onEdit={() => handleEditTask(task)} />)}{selectedDayTasks.length === 0 ? <p className="py-8 text-center text-sm text-muted-foreground">{t(showCompleted ? "calendar.dayTasksEmpty" : "calendar.dayPendingTasksEmpty")}</p> : null}</div>
          </DialogContent>
        </Dialog>
      )}
      <Suspense fallback={null}>
        <TaskFormDialog open={taskDialogOpen} onOpenChange={handleTaskDialogOpenChange} task={editingTask} submitting={updateTask.isPending} onSubmit={handleSaveTask} />
      </Suspense>
    </>
  );
}
