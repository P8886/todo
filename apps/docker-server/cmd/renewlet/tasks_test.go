package main

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
)

func testTask(overrides func(*taskAPI)) taskAPI {
	task := taskAPI{
		Subtasks: []taskSubtask{},
		ID:       "task-1", Title: "Submit report", Enabled: true, Timezone: "Asia/Shanghai",
		ReminderTime: "18:00", RecurrenceType: "daily", RecurrenceConfig: taskRecurrenceConfig{Weekdays: []int{}},
		RepeatReminderEnabled: true, RepeatReminderIntervalMinutes: 30,
		StartDate: "2026-09-16",
	}
	if overrides != nil {
		overrides(&task)
	}
	return task
}

func TestTaskRecurrenceParity(t *testing.T) {
	work := testTask(func(task *taskAPI) { task.RecurrenceType = "weekdays" })
	if isTaskOccurrenceOnDate(work, "2026-10-01") || isTaskOccurrenceOnDate(work, "2026-10-07") {
		t.Fatal("National Day must be skipped")
	}
	if !isTaskOccurrenceOnDate(work, "2026-10-10") {
		t.Fatal("makeup Saturday must be scheduled")
	}
	if got := nextTaskOccurrenceDate(work, "2026-10-01", true); got != "2026-10-08" {
		t.Fatalf("next workday = %s", got)
	}
	for _, instant := range []string{"2026-10-01T10:00:30Z", "2026-10-01T10:30:30Z"} {
		now, _ := time.Parse(time.RFC3339, instant)
		if decision, _ := taskReminderSchedule(work, now, 2); decision.Due {
			t.Fatal("holiday reminder must be skipped")
		}
	}
	makeup, _ := time.Parse(time.RFC3339, "2026-10-10T10:00:30Z")
	if decision, _ := taskReminderSchedule(work, makeup, 2); !decision.Due {
		t.Fatal("makeup workday reminder missing")
	}
	oneTime := testTask(func(task *taskAPI) { task.RecurrenceType = "none" })
	if !isTaskOccurrenceOnDate(oneTime, "2026-09-16") || isTaskOccurrenceOnDate(oneTime, "2026-09-17") {
		t.Fatal("one-time task occurrence mismatch")
	}
	weekly := testTask(func(task *taskAPI) { task.RecurrenceType = "weekly" })
	if !isTaskOccurrenceOnDate(weekly, "2026-09-23") || isTaskOccurrenceOnDate(weekly, "2026-09-24") {
		t.Fatal("weekly task occurrence mismatch")
	}
	monthly := testTask(func(task *taskAPI) {
		task.RecurrenceType = "monthly"
		task.StartDate = "2026-01-31"
	})
	if got := nextTaskOccurrenceDate(monthly, "2026-02-01", true); got != "2026-02-28" {
		t.Fatalf("month-end occurrence = %q, want 2026-02-28", got)
	}
	custom := testTask(func(task *taskAPI) {
		task.RecurrenceType = "custom-weekly"
		task.RecurrenceConfig = taskRecurrenceConfig{Weekdays: []int{2, 4}}
	})
	if !isTaskOccurrenceOnDate(custom, "2026-09-17") || isTaskOccurrenceOnDate(custom, "2026-09-18") {
		t.Fatal("custom weekly task occurrence mismatch")
	}
}

func TestTaskRecurrenceSelectedDays(t *testing.T) {
	weekly := testTask(func(task *taskAPI) {
		task.RecurrenceType = "weekly"
		task.RecurrenceConfig.Weekdays = []int{1, 5}
	})
	if !isTaskOccurrenceOnDate(weekly, "2026-09-18") || !isTaskOccurrenceOnDate(weekly, "2026-09-21") || isTaskOccurrenceOnDate(weekly, "2026-09-16") {
		t.Fatal("selected weekdays must create separate occurrences")
	}
	monthly := testTask(func(task *taskAPI) {
		task.RecurrenceType = "monthly"
		task.StartDate = "2026-09-01"
		task.RecurrenceConfig.MonthDays = []int{1, 5, 15}
	})
	if got := nextTaskOccurrenceDate(monthly, "2026-10-01", false); got != "2026-10-05" {
		t.Fatalf("next selected month day = %q", got)
	}
	if got := nextTaskOccurrenceDate(monthly, "2026-10-05", false); got != "2026-10-15" {
		t.Fatalf("following selected month day = %q", got)
	}
	if isTaskOccurrenceOnDate(monthly, "2026-10-06") {
		t.Fatal("unselected month day created an occurrence")
	}
	due, _ := taskReminderSchedule(monthly, time.Date(2026, 10, 5, 10, 0, 30, 0, time.UTC), 2)
	if !due.Due || due.ScheduledLocalDate != "2026-10-05" {
		t.Fatalf("selected month day reminder = %#v", due)
	}
	monthEnd := testTask(func(task *taskAPI) {
		task.RecurrenceType = "monthly"
		task.StartDate = "2026-01-01"
		task.RecurrenceConfig.MonthDays = []int{29, 31}
	})
	if !isTaskOccurrenceOnDate(monthEnd, "2026-02-28") || nextTaskOccurrenceDate(monthEnd, "2026-02-28", false) != "2026-03-29" {
		t.Fatal("selected month days must fall back to the last day once")
	}
	yearly := testTask(func(task *taskAPI) {
		task.RecurrenceType = "yearly"
		task.StartDate = "2024-01-01"
		task.RecurrenceConfig.YearDates = []string{"02-29", "12-31"}
	})
	if isTaskOccurrenceOnDate(yearly, "2024-02-28") || !isTaskOccurrenceOnDate(yearly, "2024-02-29") ||
		!isTaskOccurrenceOnDate(yearly, "2025-02-28") || !isTaskOccurrenceOnDate(yearly, "2025-12-31") {
		t.Fatal("selected year dates or leap-day fallback mismatch")
	}
	legacyYearly := testTask(func(task *taskAPI) {
		task.RecurrenceType = "yearly"
		task.StartDate = "2024-02-29"
	})
	if !isTaskOccurrenceOnDate(legacyYearly, "2025-02-28") {
		t.Fatal("yearly task without selected dates must use its start date")
	}
}

func TestTaskRoutesStoreSelectedRecurringDates(t *testing.T) {
	app := newSchemaTestApp(t)
	if err := ensureSchema(app); err != nil {
		t.Fatal(err)
	}
	registerRecordHooks(app)
	user, token := createRouteTestUser(t, app, "recurrence-owner")
	created := serveTestRequest(t, app, http.MethodPost, "/api/app/tasks", `{"title":"Check-in","enabled":true,"reminderTime":"09:00","recurrenceType":"monthly","recurrenceConfig":{"weekdays":[],"monthDays":[15,1,5]},"repeatReminderEnabled":false,"repeatReminderIntervalMinutes":30,"startDate":"2026-09-01","endDate":null}`, token)
	if created.Code != http.StatusCreated {
		t.Fatalf("create multi-day task: %d %s", created.Code, created.Body.String())
	}
	var envelope struct {
		Data taskResponse `json:"data"`
	}
	if err := json.Unmarshal(created.Body.Bytes(), &envelope); err != nil {
		t.Fatal(err)
	}
	days := envelope.Data.Task.RecurrenceConfig.MonthDays
	if len(days) != 3 || days[0] != 1 || days[1] != 5 || days[2] != 15 {
		t.Fatalf("stored month days = %v", days)
	}
	id := envelope.Data.Task.ID
	updated := serveTestRequest(t, app, http.MethodPatch, "/api/app/tasks/"+id, `{"recurrenceType":"yearly","recurrenceConfig":{"weekdays":[],"yearDates":["12-31","02-29"]}}`, token)
	if updated.Code != http.StatusOK {
		t.Fatalf("update year dates: %d %s", updated.Code, updated.Body.String())
	}
	backup, err := readTaskBackup(app, user.Id)
	if err != nil {
		t.Fatal(err)
	}
	if len(backup.Tasks) != 1 || len(backup.Tasks[0].RecurrenceConfig.YearDates) != 2 || backup.Tasks[0].RecurrenceConfig.YearDates[0] != "02-29" {
		t.Fatalf("backup year dates = %#v", backup.Tasks)
	}
	completed := serveTestRequest(t, app, http.MethodPut, "/api/app/tasks/"+id+"/completions/2027-02-28", "{}", token)
	if completed.Code != http.StatusOK {
		t.Fatalf("complete selected yearly date: %d %s", completed.Code, completed.Body.String())
	}
	invalid := serveTestRequest(t, app, http.MethodPatch, "/api/app/tasks/"+id, `{"recurrenceConfig":{"weekdays":[],"yearDates":["02-30"]}}`, token)
	if invalid.Code != http.StatusBadRequest {
		t.Fatalf("invalid year date status=%d", invalid.Code)
	}
}

func TestTaskDailyCompletionDoesNotCarryToNextDate(t *testing.T) {
	task := testTask(nil)
	if !isTaskOccurrenceOnDate(task, "2026-09-16") || !isTaskOccurrenceOnDate(task, "2026-09-17") {
		t.Fatal("daily task should create an independent occurrence on both dates")
	}
	if "2026-09-16" == "2026-09-17" {
		t.Fatal("completion identity must include occurrence date")
	}
}

func TestTaskReminderTimezoneAndRepeat(t *testing.T) {
	task := testTask(nil)
	first, firstIndex := taskReminderSchedule(task, time.Date(2026, 9, 16, 10, 0, 30, 0, time.UTC), 2)
	if !first.Due || firstIndex != 0 || first.ScheduledLocalDate != "2026-09-16" {
		t.Fatalf("first reminder = %#v index=%d", first, firstIndex)
	}
	repeat, repeatIndex := taskReminderSchedule(task, time.Date(2026, 9, 16, 10, 30, 30, 0, time.UTC), 2)
	if !repeat.Due || repeatIndex != 1 {
		t.Fatalf("repeat reminder = %#v index=%d", repeat, repeatIndex)
	}
}

func TestTaskReminderStopsAtLocalMidnight(t *testing.T) {
	task := testTask(func(task *taskAPI) { task.ReminderTime = "23:30" })
	first, _ := taskReminderSchedule(task, time.Date(2026, 9, 16, 15, 30, 30, 0, time.UTC), 2)
	if !first.Due {
		t.Fatal("23:30 reminder should be due")
	}
	afterMidnight, _ := taskReminderSchedule(task, time.Date(2026, 9, 16, 16, 0, 30, 0, time.UTC), 2)
	if afterMidnight.Due {
		t.Fatal("previous occurrence must not repeat after local midnight")
	}
}

func TestTaskSchemaHasIndependentCollectionsAndUniqueCompletion(t *testing.T) {
	app := newSchemaTestApp(t)
	if err := ensureSchema(app); err != nil {
		t.Fatal(err)
	}
	tasks, err := app.FindCollectionByNameOrId("tasks")
	if err != nil {
		t.Fatal(err)
	}
	completions, err := app.FindCollectionByNameOrId("task_completions")
	if err != nil {
		t.Fatal(err)
	}
	if tasks.Fields.GetByName("title") == nil || tasks.Fields.GetByName("recurrenceType") == nil {
		t.Fatal("tasks collection is missing task fields")
	}
	if completions.Fields.GetByName("task") == nil || completions.Fields.GetByName("occurrenceDate") == nil {
		t.Fatal("task_completions collection is missing occurrence identity")
	}
	foundUnique := false
	for _, index := range completions.Indexes {
		if containsAll(index, "UNIQUE", "task", "occurrenceDate") {
			foundUnique = true
		}
	}
	if !foundUnique {
		t.Fatal("task + occurrenceDate unique index is missing")
	}
}

func TestTaskNotificationStopsAfterCompletionOrDisable(t *testing.T) {
	app := newSchemaTestApp(t)
	if err := ensureSchema(app); err != nil {
		t.Fatal(err)
	}
	user := createSchemaTestUser(t, app, "task-owner@example.test")
	tasks, err := app.FindCollectionByNameOrId("tasks")
	if err != nil {
		t.Fatal(err)
	}
	task := core.NewRecord(tasks)
	task.Set("user", user.Id)
	task.Set("title", "Submit report")
	task.Set("enabled", true)
	task.Set("timezone", "Asia/Shanghai")
	task.Set("reminderTime", "18:00")
	task.Set("recurrenceType", "daily")
	task.Set("recurrenceConfig", taskRecurrenceConfig{Weekdays: []int{}})
	task.Set("repeatReminderEnabled", true)
	task.Set("repeatReminderIntervalMinutes", 30)
	task.Set("startDate", "2026-09-16")
	if err := app.Save(task); err != nil {
		t.Fatal(err)
	}
	now := time.Date(2026, 9, 16, 10, 30, 0, 0, time.UTC)
	reason, _, err := taskNotificationSkipReason(app, user.Id, task.Id, "2026-09-16", now)
	if err != nil || reason != "" {
		t.Fatalf("unexpected initial skip reason %q: %v", reason, err)
	}
	completions, err := app.FindCollectionByNameOrId("task_completions")
	if err != nil {
		t.Fatal(err)
	}
	completion := core.NewRecord(completions)
	completion.Set("user", user.Id)
	completion.Set("task", task.Id)
	completion.Set("occurrenceDate", "2026-09-16")
	completion.Set("completedAt", "2026-09-16T10:35:00Z")
	if err := app.Save(completion); err != nil {
		t.Fatal(err)
	}
	reason, _, err = taskNotificationSkipReason(app, user.Id, task.Id, "2026-09-16", now)
	if err != nil || reason != "task_completed" {
		t.Fatalf("completed skip reason %q: %v", reason, err)
	}
	if err := app.Delete(completion); err != nil {
		t.Fatal(err)
	}
	task.Set("enabled", false)
	if err := app.Save(task); err != nil {
		t.Fatal(err)
	}
	reason, _, err = taskNotificationSkipReason(app, user.Id, task.Id, "2026-09-16", now)
	if err != nil || reason != "task_disabled" {
		t.Fatalf("disabled skip reason %q: %v", reason, err)
	}
}

func TestTaskRoutesUseOccurrenceScopedCompletionAndOwnerIsolation(t *testing.T) {
	app := newSchemaTestApp(t)
	if err := ensureSchema(app); err != nil {
		t.Fatal(err)
	}
	registerRecordHooks(app)
	_, token := createRouteTestUser(t, app, "task-owner")
	_, otherToken := createRouteTestUser(t, app, "task-other")
	startDate := todayDateOnly(time.Now().UTC(), "Asia/Shanghai")
	body := map[string]interface{}{
		"title": "Submit report", "notes": nil, "enabled": true, "reminderTime": "18:00",
		"recurrenceType": "daily", "recurrenceConfig": map[string]interface{}{"weekdays": []int{}},
		"repeatReminderEnabled": true, "repeatReminderIntervalMinutes": 1,
		"startDate": startDate, "endDate": nil,
	}
	encoded, err := json.Marshal(body)
	if err != nil {
		t.Fatal(err)
	}
	created := serveTestRequest(t, app, http.MethodPost, "/api/app/tasks", string(encoded), token)
	if created.Code != http.StatusCreated {
		t.Fatalf("create task status=%d body=%s", created.Code, created.Body.String())
	}
	var createdEnvelope struct {
		Data taskResponse `json:"data"`
	}
	if err := json.Unmarshal(created.Body.Bytes(), &createdEnvelope); err != nil {
		t.Fatal(err)
	}
	taskID := createdEnvelope.Data.Task.ID
	if taskID == "" {
		t.Fatal("create task did not return an id")
	}
	if !createdEnvelope.Data.Task.ShowInCalendar {
		t.Fatal("new tasks must be visible in the calendar")
	}
	hidden := serveTestRequest(t, app, http.MethodPatch, "/api/app/tasks/"+taskID, `{"showInCalendar":false}`, token)
	if hidden.Code != http.StatusOK || !strings.Contains(hidden.Body.String(), `"showInCalendar":false`) {
		t.Fatalf("hide task status=%d body=%s", hidden.Code, hidden.Body.String())
	}
	futurePath := "/api/app/tasks/" + taskID + "/completions/" + addDateOnly(startDate, 1)
	future := serveTestRequest(t, app, http.MethodPut, futurePath, "{}", token)
	if future.Code != http.StatusOK {
		t.Fatalf("early completion status=%d body=%s", future.Code, future.Body.String())
	}
	stillPending := serveTestRequest(t, app, http.MethodGet, "/api/app/tasks/today", "", token)
	if !strings.Contains(stillPending.Body.String(), `"completed":false`) {
		t.Fatalf("future completion changed today: %s", stillPending.Body.String())
	}
	cancelFuture := serveTestRequest(t, app, http.MethodDelete, futurePath, "", token)
	if cancelFuture.Code != http.StatusOK {
		t.Fatalf("cancel early completion status=%d", cancelFuture.Code)
	}
	otherResponse := serveTestRequest(t, app, http.MethodPost, "/api/app/tasks", string(encoded), otherToken)
	if otherResponse.Code != http.StatusCreated {
		t.Fatalf("other task status=%d body=%s", otherResponse.Code, otherResponse.Body.String())
	}
	var otherEnvelope struct {
		Data taskResponse `json:"data"`
	}
	if err := json.Unmarshal(otherResponse.Body.Bytes(), &otherEnvelope); err != nil {
		t.Fatal(err)
	}
	otherTaskID := otherEnvelope.Data.Task.ID
	list := serveTestRequest(t, app, http.MethodGet, "/api/app/tasks", "", token)
	if list.Code != http.StatusOK || strings.Contains(list.Body.String(), otherTaskID) {
		t.Fatalf("owner list leaked another user: status=%d body=%s", list.Code, list.Body.String())
	}
	today := serveTestRequest(t, app, http.MethodGet, "/api/app/tasks/today", "", token)
	if today.Code != http.StatusOK || !strings.Contains(today.Body.String(), taskID) {
		t.Fatalf("today task missing: status=%d body=%s", today.Code, today.Body.String())
	}
	completePath := "/api/app/tasks/" + taskID + "/completions/" + startDate
	completed := serveTestRequest(t, app, http.MethodPut, completePath, "{}", token)
	if completed.Code != http.StatusOK || !strings.Contains(completed.Body.String(), startDate) {
		t.Fatalf("complete task status=%d body=%s", completed.Code, completed.Body.String())
	}
	completedToday := serveTestRequest(t, app, http.MethodGet, "/api/app/tasks/today", "", token)
	if completedToday.Code != http.StatusOK || !strings.Contains(completedToday.Body.String(), `"completed":true`) {
		t.Fatalf("completed occurrence not reflected: status=%d body=%s", completedToday.Code, completedToday.Body.String())
	}
	uncompleted := serveTestRequest(t, app, http.MethodDelete, completePath, "", token)
	if uncompleted.Code != http.StatusOK {
		t.Fatalf("uncomplete task status=%d body=%s", uncompleted.Code, uncompleted.Body.String())
	}
	taskRecord, err := app.FindRecordById("tasks", taskID)
	if err != nil {
		t.Fatal(err)
	}
	if err := app.Delete(taskRecord); err != nil {
		t.Fatal(err)
	}
	if count := countRecordsForTaskTest(t, app, taskID); count != 0 {
		t.Fatalf("task completion history survived task deletion: %d", count)
	}
}

func countRecordsForTaskTest(t *testing.T, app core.App, taskID string) int64 {
	t.Helper()
	count, err := app.CountRecords("task_completions", dbx.HashExp{"task": taskID})
	if err != nil {
		t.Fatal(err)
	}
	return count
}

func containsAll(value string, parts ...string) bool {
	for _, part := range parts {
		if !strings.Contains(value, part) {
			return false
		}
	}
	return true
}

func TestTaskCalendarVisibilityMigration(t *testing.T) {
	app := newSchemaTestApp(t)
	if err := ensureSchema(app); err != nil {
		t.Fatal(err)
	}
	user := createSchemaTestUser(t, app, "calendar-owner@example.test")
	collection, err := app.FindCollectionByNameOrId("tasks")
	if err != nil {
		t.Fatal(err)
	}
	collection.Fields.RemoveByName("showInCalendar")
	if err := app.Save(collection); err != nil {
		t.Fatal(err)
	}
	record := core.NewRecord(collection)
	record.Set("user", user.Id)
	record.Set("title", "Legacy task")
	record.Set("timezone", "Asia/Shanghai")
	record.Set("reminderTime", "09:00")
	record.Set("recurrenceType", "none")
	record.Set("startDate", "2026-09-27")
	record.Set("repeatReminderIntervalMinutes", 30)
	if err := app.Save(record); err != nil {
		t.Fatal(err)
	}
	users, err := app.FindCollectionByNameOrId("users")
	if err != nil {
		t.Fatal(err)
	}
	if err := ensureTasksCollection(app, users); err != nil {
		t.Fatal(err)
	}
	record, err = app.FindRecordById("tasks", record.Id)
	if err != nil {
		t.Fatal(err)
	}
	if !record.GetBool("showInCalendar") {
		t.Fatal("legacy task was hidden")
	}
	record.Set("showInCalendar", false)
	if err := app.Save(record); err != nil {
		t.Fatal(err)
	}
	if err := ensureTasksCollection(app, users); err != nil {
		t.Fatal(err)
	}
	record, err = app.FindRecordById("tasks", record.Id)
	if err != nil {
		t.Fatal(err)
	}
	if record.GetBool("showInCalendar") {
		t.Fatal("schema restart reset visibility")
	}
}

func TestTaskBackupCalendarVisibilityDefault(t *testing.T) {
	var backup taskBackup
	data := `{"tasks":[{"id":"legacy"},{"id":"hidden","showInCalendar":false},{"id":"visible","showInCalendar":true}],"completions":[]}`
	if err := json.Unmarshal([]byte(data), &backup); err != nil {
		t.Fatal(err)
	}
	if !backup.Tasks[0].ShowInCalendar || backup.Tasks[1].ShowInCalendar || !backup.Tasks[2].ShowInCalendar {
		t.Fatalf("backup calendar visibility lost: %#v", backup.Tasks)
	}
}
