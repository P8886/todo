package main

import (
	"encoding/json"
	"fmt"
	"net/http"
	"testing"
	"time"
)

func TestTaskBackupRoundTripAndConflicts(t *testing.T) {
	app := newSchemaTestApp(t)
	if err := ensureSchema(app); err != nil {
		t.Fatal(err)
	}
	registerRecordHooks(app)
	user, token := createRouteTestUser(t, app, "backup-owner")
	other, _ := createRouteTestUser(t, app, "backup-other")
	task := testTask(nil)
	notes := "Preserve notes"
	task.Notes = &notes
	task.CreatedAt = "2025-01-01T00:00:00Z"
	task.UpdatedAt = task.CreatedAt
	backup := taskBackup{SubtaskCompletions: []taskSubtaskCompletionAPI{}, Tasks: []taskAPI{task}, Completions: []taskCompletionAPI{}}
	for i := 0; i < 501; i++ {
		date := time.Date(2025, 1, 1+i, 0, 0, 0, 0, time.UTC)
		backup.Completions = append(backup.Completions, taskCompletionAPI{ID: fmt.Sprint(i), TaskID: task.ID, Title: task.Title,
			OccurrenceDate: date.Format("2006-01-02"), CompletedAt: date.Format(time.RFC3339), CreatedAt: date.Format(time.RFC3339)})
	}
	payload := importPayload{Source: "renewlet", Subscriptions: []importSubscription{}, TaskBackup: &backup}
	requestBody, err := json.Marshal(importApplyRequest{Payload: payload, ConflictMode: "skip"})
	if err != nil {
		t.Fatal(err)
	}
	applied := serveTestRequest(t, app, http.MethodPost, "/api/app/import/apply", string(requestBody), token)
	if applied.Code != http.StatusOK {
		t.Fatalf("import API: %d %s", applied.Code, applied.Body.String())
	}
	restored, err := readTaskBackup(app, user.Id)
	if err != nil {
		t.Fatal(err)
	}
	if len(restored.Tasks) != 1 || len(restored.Completions) != 501 {
		t.Fatalf("incomplete backup: %d tasks, %d completions", len(restored.Tasks), len(restored.Completions))
	}
	created, err := time.Parse(time.RFC3339Nano, restored.Tasks[0].CreatedAt)
	if err != nil || !created.Equal(time.Date(2025, 1, 1, 0, 0, 0, 0, time.UTC)) {
		t.Fatalf("creation time not preserved: %s", restored.Tasks[0].CreatedAt)
	}
	if restored.Tasks[0].Notes == nil || *restored.Tasks[0].Notes != notes {
		t.Fatal("notes were not restored")
	}
	response := serveTestRequest(t, app, http.MethodGet, "/api/app/tasks/completions", "", token)
	var envelope struct {
		Data taskCompletionsResponse `json:"data"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &envelope); err != nil {
		t.Fatal(err)
	}
	if response.Code != 200 || len(envelope.Data.Completions) != 501 {
		t.Fatalf("history truncated: %d / %d", response.Code, len(envelope.Data.Completions))
	}
	bundle, err := buildCloudBackupExportBundle(app, user, time.Now().UTC())
	if err != nil {
		t.Fatal(err)
	}
	data := bundle.Payload["data"].(map[string]interface{})
	if len(data["taskBackup"].(taskBackup).Completions) != 501 {
		t.Fatal("cloud backup omitted completions")
	}
	if err := applyImportPayload(app, user, payload, "skip", nil); err != nil {
		t.Fatal(err)
	}
	record, err := findOwnedTask(app, user.Id, importedTaskID(user.Id, task.ID))
	if err != nil {
		t.Fatal(err)
	}
	record.Set("title", "Local edit")
	if err := app.Save(record); err != nil {
		t.Fatal(err)
	}
	if err := applyImportPayload(app, user, payload, "skip", nil); err != nil {
		t.Fatal(err)
	}
	record, _ = findOwnedTask(app, user.Id, record.Id)
	if record.GetString("title") != "Local edit" {
		t.Fatal("skip overwrote task")
	}
	if err := applyImportPayload(app, other, payload, "replace", nil); err != nil {
		t.Fatal(err)
	}
	backup.Completions = []taskCompletionAPI{}
	if err := applyImportPayload(app, user, payload, "replace", nil); err != nil {
		t.Fatal(err)
	}
	restored, err = readTaskBackup(app, user.Id)
	if err != nil || len(restored.Tasks) != 1 || len(restored.Completions) != 0 || restored.Tasks[0].Title != task.Title {
		t.Fatalf("replace failed: %+v, %v", restored, err)
	}
	untouched, err := readTaskBackup(app, other.Id)
	if err != nil || len(untouched.Completions) != 501 {
		t.Fatal("restore affected another user")
	}
}

func TestTaskBackupRejectsInvalidReferences(t *testing.T) {
	backup := taskBackup{SubtaskCompletions: []taskSubtaskCompletionAPI{}, Tasks: []taskAPI{}, Completions: []taskCompletionAPI{{TaskID: "missing", OccurrenceDate: "2026-01-01"}}}
	if validateTaskBackup(&backup) == nil {
		t.Fatal("accepted orphan completion")
	}
	if validateTaskBackup(nil) != nil {
		t.Fatal("legacy backup rejected")
	}
}
