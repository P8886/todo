package main

import (
	"database/sql"
	"errors"
	"fmt"
	"log/slog"
	"strings"
	"time"

	"github.com/pocketbase/pocketbase/core"
)

const taskNotificationPageSize = 200

func runTaskNotificationCron(app core.App, now time.Time) error {
	options := resolveCronOptions(notificationCronOptions{Now: now})
	for offset := 0; ; offset += taskNotificationPageSize {
		records, err := app.FindRecordsByFilter("tasks", "enabled = true", "id", taskNotificationPageSize, offset)
		if err != nil {
			return err
		}
		for _, record := range records {
			if err := processTaskNotification(app, record, options); err != nil {
				slog.Error("task notification failed", "task", record.Id, "error", err)
			}
		}
		if len(records) < taskNotificationPageSize {
			return nil
		}
	}
}

func processTaskNotification(app core.App, candidate *core.Record, options notificationCronOptions) error {
	userID := candidate.GetString("user")
	if userID == "" || demoModePolicy.IsUserID(app, userID) {
		return nil
	}
	user, err := app.FindRecordById("users", userID)
	if err != nil {
		return err
	}
	if user.GetBool("banned") {
		return nil
	}
	task := taskAPIFromRecord(candidate, options.Now)
	schedule, repeatIndex := taskReminderSchedule(task, options.Now, options.WindowMinutes)
	if !schedule.Due {
		return nil
	}
	identity := notificationJobIdentity{SourceType: "task", SourceID: task.ID, OccurrenceDate: schedule.ScheduledLocalDate}
	existing, err := getNotificationJob(app, userID, schedule.ScheduledLocalDate, schedule.ScheduledLocalTime, schedule.TimeZone, identity)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return err
	}
	if existing != nil && (existing.GetString("status") == notificationStatusSent || existing.GetString("status") == notificationStatusSkipped) {
		return nil
	}
	if existing != nil && existing.GetString("status") == notificationStatusSending && !options.Force {
		age := options.Now.Sub(existing.GetDateTime("updated").Time()).Minutes()
		if age < float64(options.StaleSendingMinutes) {
			return nil
		}
	}
	if existing != nil && existing.GetString("status") == notificationStatusFailed && existing.GetInt("attempts") >= options.MaxRetries {
		return nil
	}

	_, settings, err := settingsRecordOrDefault(app, userID)
	if err != nil {
		return err
	}
	contentLocale := accountContentLocale(settings)
	settings.NotificationTimeLocal = task.ReminderTime
	due := buildTaskNotification(task, repeatIndex, options.Now, contentLocale)
	skipReason, latest, err := taskNotificationSkipReason(app, userID, task.ID, schedule.ScheduledLocalDate, options.Now)
	if err != nil {
		return err
	}
	if latest != nil {
		task = taskAPIFromRecord(latest, options.Now)
		due = buildTaskNotification(task, repeatIndex, options.Now, contentLocale)
	}
	if skipReason == "" && len(settings.EnabledChannels) == 0 {
		skipReason = "no_enabled_channels"
	}
	if skipReason != "" {
		result := createJobResult(skipReason, schedule.localScheduleOccurrence, settings, contentLocale, due, options, jobChannels{})
		return finalizeNotificationJob(app, existing, userID, schedule, notificationStatusSkipped, "", result, identity)
	}

	previousChannels := jobChannels{}
	if existing != nil && existing.GetString("status") == notificationStatusFailed {
		previousChannels = readJobChannels(existing)
	}
	channels := channelsToSend(existing, previousChannels, settings.EnabledChannels)
	if existing == nil {
		var created bool
		existing, created, err = createNotificationJob(app, userID, schedule, notificationStatusSending, 1, identity)
		if err != nil || !created {
			return err
		}
	} else if err := markNotificationJobSending(app, existing, existing.GetInt("attempts")+1); err != nil {
		return err
	}

	// job 已存在也不能信任创建时状态；渠道调用前必须重新确认 task、enabled 和 occurrence completion。
	skipReason, latest, err = taskNotificationSkipReason(app, userID, task.ID, schedule.ScheduledLocalDate, options.Now)
	if err != nil {
		return err
	}
	if latest != nil {
		unfinished, err := unfinishedTaskSubtasks(app, latest, schedule.ScheduledLocalDate)
		if err != nil {
			return err
		}
		if len(taskSubtasksFromRecord(latest)) > 0 && len(unfinished) == 0 {
			skipReason = "task_completed"
		}
		due = buildTaskNotification(taskAPIFromRecord(latest, options.Now), repeatIndex, options.Now, contentLocale, unfinished...)
	}
	if skipReason != "" {
		if latest != nil {
			due = buildTaskNotification(taskAPIFromRecord(latest, options.Now), repeatIndex, options.Now, contentLocale)
		}
		result := createJobResult(skipReason, schedule.localScheduleOccurrence, settings, contentLocale, due, options, previousChannels)
		return finalizeNotificationJob(app, existing, userID, schedule, notificationStatusSkipped, "", result, identity)
	}

	summary := sendToChannels(app, channels, settings, due, contentLocale)
	merged := mergeChannelResults(previousChannels, summary, settings.EnabledChannels)
	status := notificationStatusSent
	reason := ""
	lastError := ""
	if len(merged.Failed) > 0 {
		status = notificationStatusFailed
		reason = "some_channels_failed"
		parts := make([]string, 0, len(merged.Failed))
		for _, failure := range merged.Failed {
			parts = append(parts, failure.Channel+": "+failure.Error)
		}
		lastError = strings.Join(parts, " | ")
	}
	result := createJobResult(reason, schedule.localScheduleOccurrence, settings, contentLocale, due, options, merged)
	return finalizeNotificationJob(app, existing, userID, schedule, status, lastError, result, identity)
}

func taskReminderSchedule(task taskAPI, now time.Time, windowMinutes int) (localScheduleDecision, int) {
	localDate := todayDateOnly(now, task.Timezone)
	base := getLocalScheduleDecision(now, task.Timezone, task.ReminderTime, windowMinutes, false)
	if !isTaskOccurrenceOnDate(task, localDate) {
		base.Due = false
		base.Reason = "no_task_occurrence"
		return base, 0
	}
	first, err := getScheduleInstant(localDate, task.ReminderTime, task.Timezone)
	if err != nil || now.Before(first) {
		base.Due = false
		return base, 0
	}
	repeatIndex := 0
	candidate := first
	if task.RepeatReminderEnabled {
		interval := time.Duration(task.RepeatReminderIntervalMinutes) * time.Minute
		repeatIndex = int(now.Sub(first) / interval)
		candidate = first.Add(time.Duration(repeatIndex) * interval)
	}
	if todayDateOnly(candidate, task.Timezone) != localDate {
		base.Due = false
		base.Reason = "task_occurrence_expired"
		return base, repeatIndex
	}
	delta := int(now.Sub(candidate) / time.Minute)
	base.localScheduleOccurrence = localScheduleOccurrenceFromInstant(candidate, task.Timezone)
	base.Due = delta >= 0 && delta <= maxInt(windowMinutes, 0)
	if !base.Due {
		base.Reason = fmt.Sprintf("not_in_time_window(delta=%dm)", delta)
	}
	return base, repeatIndex
}

func taskNotificationSkipReason(app core.App, userID, taskID, occurrenceDate string, now time.Time) (string, *core.Record, error) {
	record, err := findOwnedTask(app, userID, taskID)
	if errors.Is(err, sql.ErrNoRows) {
		return "task_deleted", nil, nil
	}
	if err != nil {
		return "", nil, err
	}
	task := taskAPIFromRecord(record, now)
	if !task.Enabled {
		return "task_disabled", record, nil
	}
	if !taskOccurrenceIsCurrent(task, occurrenceDate, now) {
		return "task_occurrence_expired", record, nil
	}
	completion, err := findTaskCompletion(app, userID, taskID, occurrenceDate)
	if err == nil && completion != nil {
		return "task_completed", record, nil
	}
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return "", nil, err
	}
	return "", record, nil
}

func buildTaskNotification(task taskAPI, repeatIndex int, now time.Time, locale appLocale, unfinished ...string) notificationMessage {
	titleKey := "task.notification.title"
	if repeatIndex > 0 {
		titleKey = "task.notification.repeatTitle"
	}
	content := []string{
		task.Title,
		"",
		serverFormat(locale, "task.notification.plannedTime", map[string]interface{}{"time": task.ReminderTime}),
		serverText(locale, "task.notification.status"),
	}
	if len(unfinished) > 0 {
		content = append(content, "", serverText(locale, "task.notification.unfinishedSubtasks"))
		for _, title := range unfinished {
			content = append(content, "- " + title)
		}
	}
	return notificationMessage{
		Title: serverText(locale, titleKey) + "-" + task.Title,
		Content: strings.Join(content, "\n"),
		Timestamp:  formatNotificationTime(now, task.Timezone),
		Items:      []notificationContentItem{},
		HasPayload: true,
	}
}
