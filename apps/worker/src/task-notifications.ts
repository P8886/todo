import type { NotificationEmailMessage } from "@renewlet/shared/email-template";
import { getTaskReminderDecision, isTaskOccurrenceOnDate, taskLocalDate } from "@renewlet/shared/tasks";
import { serverFormat, serverText, type AppLocale } from "./server-i18n";
import { accountNotificationLocale } from "./notification-locale";
import { getSettings, TASK_COLUMNS } from "./db";
import type { Env, TaskRow } from "./types";
import { getTask, toTaskDefinition } from "./tasks";
import { loadWorkdayCalendar } from "./workday-calendar";
import { sendChannels } from "./notification-channel-send";
import {
  NOTIFICATION_CRON_WINDOW_MINUTES,
  NOTIFICATION_MAX_RETRIES,
  NOTIFICATION_STALE_SENDING_MINUTES,
  channelsToSend,
  createCronJobResult,
  createNotificationJob,
  finalizeNotificationJob,
  getNotificationJob,
  isNotificationJobTerminal,
  isSendingJobFresh,
  lastErrorFromChannels,
  markNotificationJobSending,
  mergeChannelResults,
  readJobChannels,
  type JobChannels,
  type NotificationJobIdentity,
} from "./notification-jobs";
import { displayTime, toRfc3339Seconds, type ScheduleOccurrence } from "./notification-schedule";

const TASK_CRON_PAGE_SIZE = 200;

export async function runScheduledTaskNotifications(env: Env, now = new Date()): Promise<void> {
  for (let offset = 0; ; offset += TASK_CRON_PAGE_SIZE) {
    const result = await env.DB.prepare(`
      SELECT ${TASK_COLUMNS} FROM tasks
      WHERE enabled = 1 AND user_id IN (SELECT id FROM users WHERE banned = 0)
      ORDER BY id LIMIT ? OFFSET ?
    `).bind(TASK_CRON_PAGE_SIZE, offset).all<TaskRow>();
    for (const row of result.results) {
      try {
        await processTaskReminder(env, row, now);
      } catch (error) {
        console.error(JSON.stringify({
          event: "task_notification_failed",
          taskId: row.id,
          error: error instanceof Error ? error.message : String(error),
        }));
      }
    }
    if (result.results.length < TASK_CRON_PAGE_SIZE) return;
  }
}

async function processTaskReminder(env: Env, candidate: TaskRow, now: Date): Promise<void> {
  const task = toTaskDefinition(candidate);
  if (task.recurrenceType === "weekdays") task.workdayCalendar = await loadWorkdayCalendar(env, Number(taskLocalDate(now, task.timezone).slice(0, 4)));
  const decision = getTaskReminderDecision(task, now, NOTIFICATION_CRON_WINDOW_MINUTES);
  if (!decision?.due) return;
  const schedule: ScheduleOccurrence = {
    scheduledLocalDate: decision.occurrenceDate,
    scheduledLocalTime: decision.scheduledLocalTime,
    timeZone: decision.timeZone,
    scheduledInstantUtc: decision.scheduledInstantUtc,
  };
  const identity: NotificationJobIdentity = {
    sourceType: "task",
    sourceId: task.id,
    occurrenceDate: decision.occurrenceDate,
  };
  const existing = await getNotificationJob(env, candidate.user_id, schedule, identity);
  if (isNotificationJobTerminal(existing)) return;
  if (existing && isSendingJobFresh(existing, now, NOTIFICATION_STALE_SENDING_MINUTES)) return;
  if (existing?.status === "failed" && existing.attempts >= NOTIFICATION_MAX_RETRIES) return;

  const latestRow = await getTask(env, candidate.user_id, candidate.id);
  const skipReason = await taskSkipReason(env, latestRow, candidate.user_id, decision.occurrenceDate, now);
  const settings = await getSettings(env, candidate.user_id);
  const locale = await accountNotificationLocale(env, candidate.user_id, settings.localePreference);
  const latestTask = latestRow ? toTaskDefinition(latestRow) : task;
  let message = taskNotificationMessage(latestTask.title, latestTask.reminderTime, decision.repeatIndex, now, latestTask.timezone, locale);

  if (skipReason || settings.enabledChannels.length === 0) {
    await finalizeNotificationJob(
      env,
      existing,
      candidate.user_id,
      schedule,
      "skipped",
      Math.max(1, existing?.attempts ?? 1),
      null,
      createCronJobResult({
        reason: skipReason || "no_enabled_channels",
        force: false,
        windowMinutes: NOTIFICATION_CRON_WINDOW_MINUTES,
        triggeredAtUtc: toRfc3339Seconds(now),
        schedule,
        settings,
        locale,
        message,
        channels: emptyJobChannels(),
      }),
      identity,
    );
    return;
  }

  const previousChannels = existing?.status === "failed" ? readJobChannels(existing) : emptyJobChannels();
  const retryChannels = channelsToSend(existing, previousChannels, settings.enabledChannels);
  let activeJob = existing;
  if (!activeJob) {
    const created = await createNotificationJob(env, candidate.user_id, schedule, "sending", 1, identity);
    if (!created.created) return;
    activeJob = created.row;
  } else {
    activeJob = await markNotificationJobSending(env, activeJob, activeJob.attempts + 1);
  }
  if (!activeJob) return;

  // 已生成 job 也不能直接发送；紧邻渠道调用前重新读取 task 和 completion，完成/禁用/删除都会转 skipped。
  const sendRow = await getTask(env, candidate.user_id, candidate.id);
  let sendSkipReason = await taskSkipReason(env, sendRow, candidate.user_id, decision.occurrenceDate, now);
  if (sendRow) {
    const sendTask = toTaskDefinition(sendRow);
    const unfinished: string[] = [];
    if (sendTask.subtasks.length > 0) {
      const completed = await env.DB.prepare("SELECT subtask_id FROM task_subtask_completions WHERE task_id = ? AND user_id = ? AND occurrence_date = ?")
        .bind(sendTask.id, candidate.user_id, decision.occurrenceDate).all<{ subtask_id: string }>();
      const completedIds = new Set(completed.results.map((item) => item.subtask_id));
      unfinished.push(...sendTask.subtasks.filter((item) => !completedIds.has(item.id)).map((item) => item.title));
    }
    if (sendTask.subtasks.length > 0 && unfinished.length === 0) sendSkipReason = "task_completed";
    message = taskNotificationMessage(sendTask.title, sendTask.reminderTime, decision.repeatIndex, now, sendTask.timezone, locale, unfinished);
  }
  if (sendSkipReason) {
    await finalizeNotificationJob(
      env,
      activeJob,
      candidate.user_id,
      schedule,
      "skipped",
      activeJob.attempts,
      null,
      createCronJobResult({
        reason: sendSkipReason,
        force: false,
        windowMinutes: NOTIFICATION_CRON_WINDOW_MINUTES,
        triggeredAtUtc: toRfc3339Seconds(now),
        schedule,
        settings,
        locale,
        message,
        channels: previousChannels,
      }),
      identity,
    );
    return;
  }

  const summary = await sendChannels(env, retryChannels, settings, message, locale);
  const channels = mergeChannelResults(previousChannels, summary, settings.enabledChannels);
  const status = channels.failed.length > 0 ? "failed" : "sent";
  await finalizeNotificationJob(
    env,
    activeJob,
    candidate.user_id,
    schedule,
    status,
    activeJob.attempts,
    lastErrorFromChannels(channels),
    createCronJobResult({
      reason: status === "failed" ? "some_channels_failed" : null,
      force: false,
      windowMinutes: NOTIFICATION_CRON_WINDOW_MINUTES,
      triggeredAtUtc: toRfc3339Seconds(now),
      schedule,
      settings,
      locale,
      message,
      channels,
    }),
    identity,
  );
}

async function taskSkipReason(
  env: Env,
  row: TaskRow | null,
  userId: string,
  occurrenceDate: string,
  now: Date,
): Promise<string> {
  if (!row) return "task_deleted";
  const task = toTaskDefinition(row);
  if (task.recurrenceType === "weekdays") task.workdayCalendar = await loadWorkdayCalendar(env, Number(occurrenceDate.slice(0, 4)));
  if (!task.enabled) return "task_disabled";
  if (taskLocalDate(now, task.timezone) !== occurrenceDate || !isTaskOccurrenceOnDate(task, occurrenceDate)) {
    return "task_occurrence_expired";
  }
  const completion = await env.DB.prepare(`
    SELECT id FROM task_completions WHERE task_id = ? AND user_id = ? AND occurrence_date = ? LIMIT 1
  `).bind(task.id, userId, occurrenceDate).first<{ id: string }>();
  return completion ? "task_completed" : "";
}

function taskNotificationMessage(
  title: string,
  reminderTime: string,
  repeatIndex: number,
  now: Date,
  timezone: string,
  locale: AppLocale,
  unfinishedSubtasks: string[] = [],
): NotificationEmailMessage {
  return {
    kind: "task",
    title: `${serverText(locale, repeatIndex > 0 ? "task.notification.repeatTitle" : "task.notification.title")}-${title}`,
    content: [
      title,
      "",
      serverFormat(locale, "task.notification.plannedTime", { time: reminderTime }),
      serverText(locale, "task.notification.status"),
      ...(unfinishedSubtasks.length > 0 ? ["", serverText(locale, "task.notification.unfinishedSubtasks"), ...unfinishedSubtasks.map((title) => `- ${title}`)] : []),
    ].join("\n"),
    timestamp: displayTime(now, { timezone }),
    hasPayload: true,
    items: [],
  };
}

function emptyJobChannels(): JobChannels {
  return { attempted: [], succeeded: [], failed: [] };
}
