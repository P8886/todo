package main

import (
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"
	"sort"
	"strings"
	"time"

	"github.com/zhiyingzzhou/renewlet/apps/docker-server/internal/workdaycalendar"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
)

const (
	taskRepeatReminderMinMinutes = 1
	taskRepeatReminderMaxMinutes = 1440
)

type taskRecurrenceConfig struct {
	Calendar          string `json:"calendar,omitempty"`
	MissingDatePolicy string `json:"missingDatePolicy,omitempty"`
	Weekdays  []int    `json:"weekdays"`
	MonthDays []int    `json:"monthDays,omitempty"`
	YearDates []string `json:"yearDates,omitempty"`
}

type taskWriteRequest struct {
	Subtasks                      optionalJSONField[[]taskSubtask]        `json:"subtasks"`
	ShowInCalendar                optionalJSONField[bool]                 `json:"showInCalendar"`
	Title                         optionalJSONField[string]               `json:"title"`
	Notes                         optionalJSONField[string]               `json:"notes"`
	Enabled                       optionalJSONField[bool]                 `json:"enabled"`
	ReminderTime                  optionalJSONField[string]               `json:"reminderTime"`
	RecurrenceType                optionalJSONField[string]               `json:"recurrenceType"`
	RecurrenceConfig              optionalJSONField[taskRecurrenceConfig] `json:"recurrenceConfig"`
	RepeatReminderEnabled         optionalJSONField[bool]                 `json:"repeatReminderEnabled"`
	RepeatReminderIntervalMinutes optionalJSONField[int]                  `json:"repeatReminderIntervalMinutes"`
	StartDate                     optionalJSONField[string]               `json:"startDate"`
	EndDate                       optionalJSONField[string]               `json:"endDate"`
}

type taskResponse struct {
	Task taskAPI `json:"task"`
}

type tasksResponse struct {
	Tasks []taskAPI `json:"tasks"`
}

type taskOccurrencesResponse struct {
	Tasks []taskOccurrenceAPI `json:"tasks"`
}

type taskCompletionsResponse struct {
	Completions []taskCompletionAPI `json:"completions"`
}

type taskCompletionResponse struct {
	Completion taskCompletionAPI `json:"completion"`
}

type taskAPI struct {
	WorkdayCalendar               map[string]bool      `json:"workdayCalendar,omitempty"`
	Subtasks                      []taskSubtask        `json:"subtasks"`
	ShowInCalendar                bool                 `json:"showInCalendar"`
	ID                            string               `json:"id"`
	Title                         string               `json:"title"`
	Notes                         *string              `json:"notes,omitempty"`
	Enabled                       bool                 `json:"enabled"`
	Timezone                      string               `json:"timezone"`
	ReminderTime                  string               `json:"reminderTime"`
	RecurrenceType                string               `json:"recurrenceType"`
	RecurrenceConfig              taskRecurrenceConfig `json:"recurrenceConfig"`
	RepeatReminderEnabled         bool                 `json:"repeatReminderEnabled"`
	RepeatReminderIntervalMinutes int                  `json:"repeatReminderIntervalMinutes"`
	StartDate                     string               `json:"startDate"`
	EndDate                       *string              `json:"endDate"`
	NextOccurrenceDate            *string              `json:"nextOccurrenceDate,omitempty"`
	CreatedAt                     string               `json:"createdAt"`
	UpdatedAt                     string               `json:"updatedAt"`
}

type taskOccurrenceAPI struct {
	taskAPI
	OccurrenceDate string  `json:"occurrenceDate"`
	Completed      bool    `json:"completed"`
	CompletedAt    *string `json:"completedAt"`
}

type taskCompletionAPI struct {
	ID             string `json:"id"`
	TaskID         string `json:"taskId"`
	Title          string `json:"title"`
	OccurrenceDate string `json:"occurrenceDate"`
	CompletedAt    string `json:"completedAt"`
	CreatedAt      string `json:"createdAt"`
}

func handleTasksList(app core.App, e *core.RequestEvent) error {
	records, err := app.FindRecordsByFilter("tasks", "user = {:user}", "-created,-id", 0, 0, dbx.Params{"user": e.Auth.Id})
	if err != nil {
		return e.InternalServerError(serverText(requestLocale(e.Request), "common.internalError"), err)
	}
	tasks := make([]taskAPI, 0, len(records))
	now := time.Now().UTC()
	for _, record := range records {
		tasks = append(tasks, taskAPIFromRecord(record, now))
	}
	return apiSuccessJSON(e, http.StatusOK, tasksResponse{Tasks: tasks})
}

func handleTaskRead(app core.App, e *core.RequestEvent) error {
	record, err := findOwnedTask(app, e.Auth.Id, e.Request.PathValue("id"))
	if err != nil {
		return e.NotFoundError(serverText(requestLocale(e.Request), "common.notFound"), err)
	}
	return apiSuccessJSON(e, http.StatusOK, taskResponse{Task: taskAPIFromRecord(record, time.Now().UTC())})
}

func handleTaskCreate(app core.App, e *core.RequestEvent) error {
	locale := requestLocale(e.Request)
	body, err := decodeStrictJSON[taskWriteRequest](e.Request, locale)
	if err != nil {
		return e.BadRequestError(validationErrorMessage(locale, "common.invalidRequestBody", err), err)
	}
	collection, err := app.FindCollectionByNameOrId("tasks")
	if err != nil {
		return e.InternalServerError(serverText(locale, "common.internalError"), err)
	}
	record := core.NewRecord(collection)
	record.Set("user", e.Auth.Id)
	record.Set("timezone", currentUserSettingsTimezone(app, e.Auth))
	if err := applyTaskWrite(record, body, true); err != nil {
		return e.BadRequestError(validationErrorMessage(locale, "common.invalidRequestBody", err), err)
	}
	if err := app.Save(record); err != nil {
		return e.BadRequestError(validationErrorMessage(locale, "common.invalidRequestBody", err), err)
	}
	return apiSuccessJSON(e, http.StatusCreated, taskResponse{Task: taskAPIFromRecord(record, time.Now().UTC())})
}

func handleTaskUpdate(app core.App, e *core.RequestEvent) error {
	locale := requestLocale(e.Request)
	record, err := findOwnedTask(app, e.Auth.Id, e.Request.PathValue("id"))
	if err != nil {
		return e.NotFoundError(serverText(locale, "common.notFound"), err)
	}
	body, err := decodeStrictJSON[taskWriteRequest](e.Request, locale)
	if err != nil {
		return e.BadRequestError(validationErrorMessage(locale, "common.invalidRequestBody", err), err)
	}
	if taskWriteRequestEmpty(body) {
		return e.BadRequestError(serverText(locale, "common.invalidRequestParameters"), nil)
	}
	if err := applyTaskWrite(record, body, false); err != nil {
		return e.BadRequestError(validationErrorMessage(locale, "common.invalidRequestBody", err), err)
	}
	if err := app.RunInTransaction(func(tx core.App) error {
		if err := tx.Save(record); err != nil {
			return err
		}
		if body.Subtasks.Set {
			return reconcileTaskSubtasks(tx, record, time.Now().UTC())
		}
		return nil
	}); err != nil {
		return e.BadRequestError(validationErrorMessage(locale, "common.invalidRequestBody", err), err)
	}
	return apiSuccessJSON(e, http.StatusOK, taskResponse{Task: taskAPIFromRecord(record, time.Now().UTC())})
}

func handleTaskDelete(app core.App, e *core.RequestEvent) error {
	record, err := findOwnedTask(app, e.Auth.Id, e.Request.PathValue("id"))
	if err != nil {
		return e.NotFoundError(serverText(requestLocale(e.Request), "common.notFound"), err)
	}
	if err := app.Delete(record); err != nil {
		return e.InternalServerError(serverText(requestLocale(e.Request), "common.internalError"), err)
	}
	return apiEmptySuccessJSON(e, http.StatusOK)
}

func handleTodayTasks(app core.App, e *core.RequestEvent) error {
	records, err := app.FindRecordsByFilter("tasks", "user = {:user} && enabled = true", "reminderTime,created,id", 0, 0, dbx.Params{"user": e.Auth.Id})
	if err != nil {
		return e.InternalServerError(serverText(requestLocale(e.Request), "common.internalError"), err)
	}
	result := make([]taskOccurrenceAPI, 0, len(records))
	now := time.Now().UTC()
	for _, record := range records {
		task := taskAPIFromRecord(record, now)
		date := todayDateOnly(now, task.Timezone)
		if !isTaskOccurrenceOnDate(task, date) {
			continue
		}
		completion, err := findTaskCompletion(app, e.Auth.Id, task.ID, date)
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return e.InternalServerError(serverText(requestLocale(e.Request), "common.internalError"), err)
		}
		occurrence := taskOccurrenceAPI{taskAPI: task, OccurrenceDate: date, Completed: completion != nil}
		if completion != nil {
			occurrence.CompletedAt = nullableString(completion.GetString("completedAt"))
		}
		result = append(result, occurrence)
	}
	return apiSuccessJSON(e, http.StatusOK, taskOccurrencesResponse{Tasks: result})
}

func handleTaskCompletions(app core.App, e *core.RequestEvent) error {
	records, err := app.FindRecordsByFilter("task_completions", "user = {:user}", "-occurrenceDate,-completedAt", 0, 0, dbx.Params{"user": e.Auth.Id})
	if err != nil {
		return e.InternalServerError(serverText(requestLocale(e.Request), "common.internalError"), err)
	}
	items := make([]taskCompletionAPI, 0, len(records))
	for _, record := range records {
		task, err := findOwnedTask(app, e.Auth.Id, record.GetString("task"))
		if err != nil {
			continue
		}
		items = append(items, taskCompletionAPIFromRecord(record, task.GetString("title")))
	}
	return apiSuccessJSON(e, http.StatusOK, taskCompletionsResponse{Completions: items})
}

func handleTaskComplete(app core.App, e *core.RequestEvent) error {
	return handleTaskParentCompletion(app, e, true)
}

func handleTaskUncomplete(app core.App, e *core.RequestEvent) error {
	return handleTaskParentCompletion(app, e, false)
}

func handleTaskParentCompletion(app core.App, e *core.RequestEvent, completed bool) error {
	locale := requestLocale(e.Request)
	task, err := findOwnedTask(app, e.Auth.Id, e.Request.PathValue("id"))
	if err != nil {
		return e.NotFoundError(serverText(locale, "common.notFound"), err)
	}
	date := e.Request.PathValue("occurrenceDate")
	now := time.Now().UTC()
	if !taskOccurrenceIsCompletable(taskAPIFromRecord(task, now), date, now) {
		return e.BadRequestError(serverText(locale, "common.invalidRequestParameters"), nil)
	}
	var completion *core.Record
	err = app.RunInTransaction(func(tx core.App) error {
		current, err := findOwnedTask(tx, e.Auth.Id, task.Id)
		if err != nil {
			return err
		}
		completion, err = setTaskParentCompletion(tx, current, date, completed, now)
		if err != nil {
			return err
		}
		for _, child := range taskSubtasksFromRecord(current) {
			if err := setTaskSubtaskCompletion(tx, current, child.ID, date, completed, now); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return e.InternalServerError(serverText(locale, "common.internalError"), err)
	}
	if completed {
		return apiSuccessJSON(e, http.StatusOK, taskCompletionResponse{Completion: taskCompletionAPIFromRecord(completion, task.GetString("title"))})
	}
	return apiEmptySuccessJSON(e, http.StatusOK)
}

func applyTaskWrite(record *core.Record, body taskWriteRequest, create bool) error {
	if create {
		record.Set("subtasks", []taskSubtask{})
	}
	if body.Subtasks.Set {
		if body.Subtasks.Null || body.Subtasks.Value == nil {
			return errors.New("TASK_SUBTASKS_REQUIRED")
		}
		for i := range body.Subtasks.Value {
			body.Subtasks.Value[i].Title = strings.TrimSpace(body.Subtasks.Value[i].Title)
		}
		if err := validateTaskSubtasks(body.Subtasks.Value); err != nil {
			return err
		}
		record.Set("subtasks", body.Subtasks.Value)
	}
	if create {
		record.Set("showInCalendar", true)
	}
	if err := setBoolRecordField(record, "showInCalendar", body.ShowInCalendar, false); err != nil {
		return err
	}
	if err := setStringRecordField(record, "title", body.Title, create, false, true); err != nil {
		return err
	}
	if err := setStringRecordField(record, "notes", body.Notes, false, true, false); err != nil {
		return err
	}
	if err := setBoolRecordField(record, "enabled", body.Enabled, create); err != nil {
		return err
	}
	if err := setStringRecordField(record, "reminderTime", body.ReminderTime, create, false, true); err != nil {
		return err
	}
	if err := setStringRecordField(record, "recurrenceType", body.RecurrenceType, create, false, true); err != nil {
		return err
	}
	if body.RecurrenceConfig.Set {
		if body.RecurrenceConfig.Null {
			return errors.New("RECURRENCE_CONFIG_REQUIRED")
		}
		if err := validateTaskMultiDates(body.RecurrenceConfig.Value); err != nil {
			return err
		}
		record.Set("recurrenceConfig", normalizeTaskRecurrenceConfig(body.RecurrenceConfig.Value))
	} else if create {
		return errors.New("RECURRENCE_CONFIG_REQUIRED")
	}
	if err := setBoolRecordField(record, "repeatReminderEnabled", body.RepeatReminderEnabled, create); err != nil {
		return err
	}
	if err := setIntRecordField(record, "repeatReminderIntervalMinutes", body.RepeatReminderIntervalMinutes, create, false); err != nil {
		return err
	}
	if err := setStringRecordField(record, "startDate", body.StartDate, create, false, true); err != nil {
		return err
	}
	if err := setStringRecordField(record, "endDate", body.EndDate, false, true, true); err != nil {
		return err
	}
	return validateTaskRecord(record)
}

func validateTaskRecord(record *core.Record) error {
	if strings.TrimSpace(record.GetString("title")) == "" || !isValidLocalTime(record.GetString("reminderTime")) || !isValidDateOnly(record.GetString("startDate")) {
		return errors.New("TASK_FIELDS_INVALID")
	}
	endDate := strings.TrimSpace(record.GetString("endDate"))
	if endDate != "" && (!isValidDateOnly(endDate) || endDate < record.GetString("startDate")) {
		return errors.New("TASK_END_DATE_INVALID")
	}
	interval := record.GetInt("repeatReminderIntervalMinutes")
	if interval < taskRepeatReminderMinMinutes || interval > taskRepeatReminderMaxMinutes {
		return errors.New("TASK_REPEAT_INTERVAL_INVALID")
	}
	recurrenceType := record.GetString("recurrenceType")
	if !validTaskRecurrenceType(recurrenceType) {
		return errors.New("TASK_RECURRENCE_INVALID")
	}
	config := taskRecurrenceConfigFromRecord(record)
	if !validLunarTaskRule(recurrenceType, config) {
		return errors.New("TASK_LUNAR_RULE_INVALID")
	}
	if recurrenceType == "custom-weekly" && len(config.Weekdays) == 0 {
		return errors.New("TASK_WEEKDAYS_REQUIRED")
	}
	return nil
}

func taskWriteRequestEmpty(body taskWriteRequest) bool {
	return !body.Subtasks.Set && !body.ShowInCalendar.Set && !body.Title.Set && !body.Notes.Set && !body.Enabled.Set && !body.ReminderTime.Set &&
		!body.RecurrenceType.Set && !body.RecurrenceConfig.Set && !body.RepeatReminderEnabled.Set &&
		!body.RepeatReminderIntervalMinutes.Set && !body.StartDate.Set && !body.EndDate.Set
}

func findOwnedTask(app core.App, userID, taskID string) (*core.Record, error) {
	return app.FindFirstRecordByFilter("tasks", "id = {:id} && user = {:user}", dbx.Params{"id": taskID, "user": userID})
}

func findTaskCompletion(app core.App, userID, taskID, occurrenceDate string) (*core.Record, error) {
	return app.FindFirstRecordByFilter(
		"task_completions",
		"task = {:task} && user = {:user} && occurrenceDate = {:date}",
		dbx.Params{"task": taskID, "user": userID, "date": occurrenceDate},
	)
}

func taskAPIFromRecord(record *core.Record, now time.Time) taskAPI {
	result := taskAPI{
		Subtasks:       taskSubtasksFromRecord(record),
		ShowInCalendar: record.GetBool("showInCalendar"),
		ID:             record.Id, Title: record.GetString("title"), Notes: nullableString(strings.TrimSpace(record.GetString("notes"))),
		Enabled: record.GetBool("enabled"), Timezone: record.GetString("timezone"), ReminderTime: record.GetString("reminderTime"),
		RecurrenceType: record.GetString("recurrenceType"), RecurrenceConfig: taskRecurrenceConfigFromRecord(record),
		RepeatReminderEnabled: record.GetBool("repeatReminderEnabled"), RepeatReminderIntervalMinutes: record.GetInt("repeatReminderIntervalMinutes"),
		StartDate: record.GetString("startDate"), EndDate: nullableString(strings.TrimSpace(record.GetString("endDate"))),
		CreatedAt: recordTimeString(record, "created"), UpdatedAt: recordTimeString(record, "updated"),
	}
	today := todayDateOnly(now, result.Timezone)
	if result.RecurrenceType == "weekdays" {
		from := today
		if result.StartDate > from {
			from = result.StartDate
		}
		date, _ := time.Parse("2006-01-02", from)
		result.WorkdayCalendar = workdaycalendar.Default.ForYear(date.Year())
		if date.Month() == time.December {
			for key, workday := range workdaycalendar.Default.ForYear(date.Year() + 1) {
				result.WorkdayCalendar[key] = workday
			}
		}
	}
	if next := nextTaskOccurrenceDate(result, today, true); next != "" {
		result.NextOccurrenceDate = &next
	}
	return result
}

func taskCompletionAPIFromRecord(record *core.Record, title string) taskCompletionAPI {
	return taskCompletionAPI{
		ID: record.Id, TaskID: record.GetString("task"), Title: title,
		OccurrenceDate: record.GetString("occurrenceDate"), CompletedAt: record.GetString("completedAt"),
		CreatedAt: recordTimeString(record, "created"),
	}
}

func taskRecurrenceConfigFromRecord(record *core.Record) taskRecurrenceConfig {
	data, err := jsonBytesFromValue(record.Get("recurrenceConfig"))
	if err != nil {
		return taskRecurrenceConfig{Weekdays: []int{}}
	}
	var config taskRecurrenceConfig
	if json.Unmarshal(data, &config) != nil {
		return taskRecurrenceConfig{Weekdays: []int{}}
	}
	return normalizeTaskRecurrenceConfig(config)
}

func normalizeTaskRecurrenceConfig(config taskRecurrenceConfig) taskRecurrenceConfig {
	seen := map[int]bool{}
	weekdays := make([]int, 0, len(config.Weekdays))
	for _, day := range config.Weekdays {
		if day < 1 || day > 7 || seen[day] {
			continue
		}
		seen[day] = true
		weekdays = append(weekdays, day)
	}
	sort.Ints(weekdays)
	seen = map[int]bool{}
	monthDays := make([]int, 0, len(config.MonthDays))
	for _, day := range config.MonthDays {
		if day < 1 || day > 31 || seen[day] {
			continue
		}
		seen[day] = true
		monthDays = append(monthDays, day)
	}
	sort.Ints(monthDays)
	seenYearDates := map[string]bool{}
	yearDates := make([]string, 0, len(config.YearDates))
	for _, date := range config.YearDates {
		if !validTaskYearDate(date, config.Calendar == "lunar") || seenYearDates[date] {
			continue
		}
		seenYearDates[date] = true
		yearDates = append(yearDates, date)
	}
	sort.Strings(yearDates)
	return taskRecurrenceConfig{Weekdays: weekdays, MonthDays: monthDays, YearDates: yearDates, Calendar: config.Calendar, MissingDatePolicy: config.MissingDatePolicy}
}

func validateTaskMultiDates(config taskRecurrenceConfig) error {
	if config.Calendar != "" && config.Calendar != "lunar" || config.MissingDatePolicy != "" && config.MissingDatePolicy != "skip" && config.MissingDatePolicy != "nearest" {
		return errors.New("TASK_LUNAR_RULE_INVALID")
	}
	maxDay := 31
	if config.Calendar == "lunar" { maxDay = 30 }
	monthDays := map[int]bool{}
	for _, day := range config.MonthDays {
		if day < 1 || day > maxDay || monthDays[day] {
			return errors.New("TASK_MONTH_DAYS_INVALID")
		}
		monthDays[day] = true
	}
	yearDates := map[string]bool{}
	for _, date := range config.YearDates {
		if !validTaskYearDate(date, config.Calendar == "lunar") || yearDates[date] {
			return errors.New("TASK_YEAR_DATES_INVALID")
		}
		yearDates[date] = true
	}
	return nil
}

func validTaskRecurrenceType(value string) bool {
	switch value {
	case "none", "daily", "weekdays", "weekly", "monthly", "yearly", "custom-weekly":
		return true
	default:
		return false
	}
}

func isTaskOccurrenceOnDate(task taskAPI, date string) bool {
	if date < task.StartDate || task.EndDate != nil && date > *task.EndDate {
		return false
	}
	current, err := time.Parse("2006-01-02", date)
	if err != nil {
		return false
	}
	start, err := time.Parse("2006-01-02", task.StartDate)
	if err != nil {
		return false
	}
	if task.RecurrenceConfig.Calendar == "lunar" && (task.RecurrenceType == "monthly" || task.RecurrenceType == "yearly") {
		return isLunarTaskOccurrence(task, current, start)
	}
	weekday := int(current.Weekday())
	if weekday == 0 {
		weekday = 7
	}
	switch task.RecurrenceType {
	case "none":
		return date == task.StartDate
	case "daily":
		return true
	case "weekdays":
		if workday, exists := task.WorkdayCalendar[date]; exists {
			return workday
		}
		if workday, exists := workdaycalendar.Default.ForYear(current.Year())[date]; exists {
			return workday
		}
		return weekday <= 5
	case "weekly", "custom-weekly":
		if len(task.RecurrenceConfig.Weekdays) == 0 {
			return task.RecurrenceType == "weekly" && current.Weekday() == start.Weekday()
		}
		for _, day := range task.RecurrenceConfig.Weekdays {
			if day == weekday {
				return true
			}
		}
		return false
	case "monthly":
		nextMonth := time.Date(current.Year(), current.Month()+1, 1, 0, 0, 0, 0, time.UTC)
		lastDay := nextMonth.AddDate(0, 0, -1).Day()
		days := task.RecurrenceConfig.MonthDays
		if len(days) == 0 {
			days = []int{start.Day()}
		}
		for _, day := range days {
			if current.Day() == min(day, lastDay) {
				return true
			}
		}
		return false
	case "yearly":
		monthDay := current.Format("01-02")
		leapFallback := monthDay == "02-28" && time.Date(current.Year(), time.March, 0, 0, 0, 0, 0, time.UTC).Day() == 28
		dates := task.RecurrenceConfig.YearDates
		if len(dates) == 0 {
			dates = []string{start.Format("01-02")}
		}
		for _, date := range dates {
			if date == monthDay || date == "02-29" && leapFallback {
				return true
			}
		}
		return false
	default:
		return false
	}
}

func nextTaskOccurrenceDate(task taskAPI, fromDate string, inclusive bool) string {
	if task.RecurrenceConfig.Calendar == "lunar" && (task.RecurrenceType == "monthly" || task.RecurrenceType == "yearly") {
		return nextLunarTaskOccurrenceDate(task, fromDate, inclusive)
	}
	cursor := fromDate
	if !inclusive {
		cursor = addDateOnly(cursor, 1)
	}
	if cursor < task.StartDate {
		cursor = task.StartDate
	}
	for checked := 0; checked < 3660; checked++ {
		if task.EndDate != nil && cursor > *task.EndDate {
			return ""
		}
		if isTaskOccurrenceOnDate(task, cursor) {
			return cursor
		}
		if task.RecurrenceType == "none" && cursor >= task.StartDate {
			return ""
		}
		cursor = addDateOnly(cursor, 1)
	}
	return ""
}

func taskOccurrenceIsCurrent(task taskAPI, occurrenceDate string, now time.Time) bool {
	return occurrenceDate == todayDateOnly(now, task.Timezone) && isTaskOccurrenceOnDate(task, occurrenceDate)
}

func taskOccurrenceIsCompletable(task taskAPI, occurrenceDate string, now time.Time) bool {
	return isTaskOccurrenceOnDate(task, occurrenceDate)
}
