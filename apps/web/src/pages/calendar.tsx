/**
 * 续费日历页（/calendar）。
 *
 * 功能：
 * - 以日历方式展示订阅的 nextBillingDate
 * - 支持从日历点击订阅并进入编辑
 */

import { useState } from "react";
import { Header } from '@/components/header';
import { TaskCalendar } from "@/components/task-calendar";
import { BackToTopFloatButton } from '@/components/back-to-top-float-button';
import { QueryErrorState } from '@/components/query-error-state';
import { useTasks, useTaskCompletions } from "@/hooks/use-tasks";
import { useSettings } from "@/hooks/use-settings";
import { useRouteReady } from '@/components/route-progress';
export default function Calendar() {
  const [currentMonth, setCurrentMonth] = useState(() => new Date());
  const tasks = useTasks();
  const completions = useTaskCompletions();
  const settings = useSettings();
  useRouteReady(tasks.isPending || completions.isPending || settings.isPending);
  const error = tasks.error ?? completions.error ?? settings.error;
  return <div className="app-page bg-background sm:flex sm:h-(--app-viewport-height) sm:min-h-0 sm:flex-col"><Header /><main className="app-main mx-auto w-full max-w-7xl sm:flex sm:min-h-0 sm:flex-1 sm:flex-col sm:py-4">{error ? <QueryErrorState error={error} onRetry={() => Promise.all([tasks.refetch(), completions.refetch(), settings.refetch()])} /> : <TaskCalendar currentMonth={currentMonth} onCurrentMonthChange={setCurrentMonth} />}</main><BackToTopFloatButton /></div>;
}
