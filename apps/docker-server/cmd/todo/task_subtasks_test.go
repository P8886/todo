package main

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
)

func TestTaskSubtaskCheckInsAndBackup(t *testing.T) {
	app := newSchemaTestApp(t)
	if err := ensureSchema(app); err != nil {
		t.Fatal(err)
	}
	registerRecordHooks(app)
	user, token := createRouteTestUser(t, app, "subtask-owner")
	_, otherToken := createRouteTestUser(t, app, "subtask-other")
	date := addDateOnly(todayDateOnly(time.Now().UTC(), "Asia/Shanghai"), -2)
	children := []taskSubtask{}
	for i := 0; i < 6; i++ {
		children = append(children, taskSubtask{ID: fmt.Sprintf("card-%d", i), Title: fmt.Sprintf("Test card %d", i+1)})
	}
	body := map[string]interface{}{
		"title": "Mobile check-in", "enabled": true, "reminderTime": "18:00", "subtasks": children,
		"recurrenceType": "daily", "recurrenceConfig": map[string]interface{}{"weekdays": []int{}},
		"repeatReminderEnabled": true, "repeatReminderIntervalMinutes": 30, "startDate": date, "endDate": nil,
	}
	encoded, _ := json.Marshal(body)
	created := serveTestRequest(t, app, http.MethodPost, "/api/app/tasks", string(encoded), token)
	if created.Code != http.StatusCreated {
		t.Fatalf("create: %d %s", created.Code, created.Body.String())
	}
	var envelope struct {
		Data taskResponse `json:"data"`
	}
	if err := json.Unmarshal(created.Body.Bytes(), &envelope); err != nil {
		t.Fatal(err)
	}
	id := envelope.Data.Task.ID
	path := func(child string) string {
		return "/api/app/tasks/" + id + "/subtasks/" + child + "/completions/" + date
	}
	setChild := func(child, method string) {
		t.Helper()
		response := serveTestRequest(t, app, method, path(child), "", token)
		if response.Code != http.StatusOK {
			t.Fatalf("child: %d %s", response.Code, response.Body.String())
		}
	}
	setChild("card-0", http.MethodPut)
	task, _ := findOwnedTask(app, user.Id, id)
	unfinished, err := unfinishedTaskSubtasks(app, task, date)
	if err != nil || len(unfinished) != 5 {
		t.Fatalf("unfinished: %v %v", unfinished, err)
	}
	message := buildTaskNotification(taskAPIFromRecord(task, time.Now()), 0, time.Now(), appLocale("en-US"), unfinished...)
	if strings.Contains(message.Content, "Test card 1") || !strings.Contains(message.Content, "Test card 6") {
		t.Fatalf("notification lists wrong children: %s", message.Content)
	}
	backup, err := readTaskBackup(app, user.Id)
	if err != nil || len(backup.SubtaskCompletions) != 1 || len(backup.Completions) != 0 {
		t.Fatalf("partial progress: %+v %v", backup, err)
	}
	for i := 1; i < 6; i++ {
		setChild(fmt.Sprintf("card-%d", i), http.MethodPut)
	}
	if countRecordsForTaskTest(t, app, id) != 1 {
		t.Fatal("all children did not complete the parent")
	}
	setChild("card-0", http.MethodDelete)
	if countRecordsForTaskTest(t, app, id) != 0 {
		t.Fatal("unchecking a child left the parent completed")
	}
	parentPath := "/api/app/tasks/" + id + "/completions/" + date
	if response := serveTestRequest(t, app, http.MethodPut, parentPath, "", token); response.Code != http.StatusOK {
		t.Fatal(response.Body.String())
	}
	count, _ := app.CountRecords("task_subtask_completions", dbx.HashExp{"task": id})
	if count != 6 {
		t.Fatalf("parent completion checked %d children", count)
	}
	if response := serveTestRequest(t, app, http.MethodDelete, parentPath, "", token); response.Code != http.StatusOK {
		t.Fatal(response.Body.String())
	}
	count, _ = app.CountRecords("task_subtask_completions", dbx.HashExp{"task": id})
	if count != 0 {
		t.Fatal("parent uncheck left child progress")
	}
	if response := serveTestRequest(t, app, http.MethodPut, path("card-0"), "", otherToken); response.Code != http.StatusNotFound {
		t.Fatal("another user could change child progress")
	}
	if err := app.RunInTransaction(func(tx core.App) error { return applyImportedTasks(tx, user.Id, &backup, "replace") }); err != nil {
		t.Fatal(err)
	}
	restored, err := readTaskBackup(app, user.Id)
	if err != nil || len(restored.SubtaskCompletions) != 1 || len(restored.Tasks[0].Subtasks) != 6 || len(restored.Completions) != 0 {
		t.Fatalf("restore lost partial progress: %+v %v", restored, err)
	}
	futurePath := "/api/app/tasks/" + id + "/subtasks/card-0/completions/" + addDateOnly(todayDateOnly(time.Now().UTC(), "Asia/Shanghai"), 1)
	if response := serveTestRequest(t, app, http.MethodPut, futurePath, "", token); response.Code != http.StatusOK {
		t.Fatal(response.Body.String())
	}
	if countRecordsForTaskTest(t, app, id) != 0 {
		t.Fatal("future child check-in completed another occurrence")
	}
}
