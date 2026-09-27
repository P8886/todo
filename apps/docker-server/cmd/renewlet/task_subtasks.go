package main

import (
	"database/sql"
	"errors"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
)

type taskSubtask struct {
	ID    string `json:"id"`
	Title string `json:"title"`
}

type taskSubtaskCompletionAPI struct {
	ID             string `json:"id"`
	TaskID         string `json:"taskId"`
	SubtaskID      string `json:"subtaskId"`
	OccurrenceDate string `json:"occurrenceDate"`
	CompletedAt    string `json:"completedAt"`
	CreatedAt      string `json:"createdAt"`
}

func validateTaskSubtasks(items []taskSubtask) error {
	ids := map[string]bool{}
	for _, item := range items {
		if item.ID == "" || utf8.RuneCountInString(item.ID) > 256 || ids[item.ID] || strings.TrimSpace(item.Title) == "" || utf8.RuneCountInString(item.Title) > 160 {
			return errors.New("TASK_SUBTASK_INVALID")
		}
		ids[item.ID] = true
	}
	return nil
}

func taskSubtasksFromRecord(record *core.Record) []taskSubtask {
	items := []taskSubtask{}
	_ = record.UnmarshalJSONField("subtasks", &items)
	if items == nil {
		return []taskSubtask{}
	}
	return items
}

func ensureTaskSubtaskCompletionsCollection(app core.App, users *core.Collection) error {
	tasks, err := app.FindCollectionByNameOrId("tasks")
	if err != nil {
		return err
	}
	return ensureCollection(app, "task_subtask_completions", func(c *core.Collection) error {
		ownerRules(c)
		for _, field := range []core.Field{
			userRelation(users),
			&core.RelationField{Name: "task", CollectionId: tasks.Id, CascadeDelete: true, MinSelect: 1, MaxSelect: 1, Required: true},
			&core.TextField{Name: "subtaskId", Required: true, Max: 256},
			&core.TextField{Name: "occurrenceDate", Required: true, Max: 10, Pattern: `^\d{4}-\d{2}-\d{2}$`},
			&core.TextField{Name: "completedAt", Required: true, Max: 40},
		} {
			if err := upsertField(c, field); err != nil {
				return err
			}
		}
		if err := ensureAutodates(c); err != nil {
			return err
		}
		c.AddIndex("idx_task_subtask_completions_unique", true, "task, subtaskId, occurrenceDate", "")
		c.AddIndex("idx_task_subtask_completions_user_date", false, "user, occurrenceDate", "")
		return nil
	})
}

func taskSubtaskCompletionFromRecord(record *core.Record) taskSubtaskCompletionAPI {
	return taskSubtaskCompletionAPI{
		ID: record.Id, TaskID: record.GetString("task"), SubtaskID: record.GetString("subtaskId"),
		OccurrenceDate: record.GetString("occurrenceDate"), CompletedAt: record.GetString("completedAt"), CreatedAt: recordTimeString(record, "created"),
	}
}

func handleTaskSubtaskCompletions(app core.App, e *core.RequestEvent) error {
	records, err := app.FindRecordsByFilter("task_subtask_completions", "user = {:user}", "", 0, 0, dbx.Params{"user": e.Auth.Id})
	if err != nil {
		return e.InternalServerError(serverText(requestLocale(e.Request), "common.internalError"), err)
	}
	items := []taskSubtaskCompletionAPI{}
	for _, record := range records {
		items = append(items, taskSubtaskCompletionFromRecord(record))
	}
	return apiSuccessJSON(e, http.StatusOK, map[string]interface{}{"completions": items})
}

func setTaskParentCompletion(app core.App, task *core.Record, date string, completed bool, now time.Time) (*core.Record, error) {
	completion, err := findTaskCompletion(app, task.GetString("user"), task.Id, date)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return nil, err
	}
	if !completed {
		if completion != nil {
			return nil, app.Delete(completion)
		}
		return nil, nil
	}
	if completion != nil {
		return completion, nil
	}
	collection, err := app.FindCollectionByNameOrId("task_completions")
	if err != nil {
		return nil, err
	}
	completion = core.NewRecord(collection)
	completion.Set("user", task.GetString("user"))
	completion.Set("task", task.Id)
	completion.Set("occurrenceDate", date)
	completion.Set("completedAt", now.Format(time.RFC3339Nano))
	return completion, app.Save(completion)
}

func setTaskSubtaskCompletion(app core.App, task *core.Record, subtaskID, date string, completed bool, now time.Time) error {
	record, err := app.FindFirstRecordByFilter("task_subtask_completions", "user = {:user} && task = {:task} && subtaskId = {:subtask} && occurrenceDate = {:date}",
		dbx.Params{"user": task.GetString("user"), "task": task.Id, "subtask": subtaskID, "date": date})
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return err
	}
	if !completed {
		if record != nil {
			return app.Delete(record)
		}
		return nil
	}
	if record != nil {
		return nil
	}
	collection, err := app.FindCollectionByNameOrId("task_subtask_completions")
	if err != nil {
		return err
	}
	record = core.NewRecord(collection)
	record.Set("user", task.GetString("user"))
	record.Set("task", task.Id)
	record.Set("subtaskId", subtaskID)
	record.Set("occurrenceDate", date)
	record.Set("completedAt", now.Format(time.RFC3339Nano))
	return app.Save(record)
}

func unfinishedTaskSubtasks(app core.App, task *core.Record, date string) ([]string, error) {
	if len(taskSubtasksFromRecord(task)) == 0 {
		return []string{}, nil
	}
	records, err := app.FindRecordsByFilter("task_subtask_completions", "user = {:user} && task = {:task} && occurrenceDate = {:date}", "", 0, 0,
		dbx.Params{"user": task.GetString("user"), "task": task.Id, "date": date})
	if err != nil {
		return nil, err
	}
	done := map[string]bool{}
	for _, record := range records {
		done[record.GetString("subtaskId")] = true
	}
	unfinished := []string{}
	for _, child := range taskSubtasksFromRecord(task) {
		if !done[child.ID] {
			unfinished = append(unfinished, child.Title)
		}
	}
	return unfinished, nil
}

func syncTaskParentCompletion(app core.App, task *core.Record, date string, now time.Time) error {
	if len(taskSubtasksFromRecord(task)) == 0 {
		return nil
	}
	unfinished, err := unfinishedTaskSubtasks(app, task, date)
	if err != nil {
		return err
	}
	_, err = setTaskParentCompletion(app, task, date, len(unfinished) == 0, now)
	return err
}

func handleTaskSubtaskCompleted(app core.App, e *core.RequestEvent, completed bool) error {
	locale := requestLocale(e.Request)
	task, err := findOwnedTask(app, e.Auth.Id, e.Request.PathValue("id"))
	if err != nil {
		return e.NotFoundError(serverText(locale, "common.notFound"), err)
	}
	date, subtaskID := e.Request.PathValue("occurrenceDate"), e.Request.PathValue("subtaskId")
	now := time.Now().UTC()
	err = app.RunInTransaction(func(tx core.App) error {
		current, err := findOwnedTask(tx, e.Auth.Id, task.Id)
		if err != nil {
			return err
		}
		if !taskOccurrenceIsCompletable(taskAPIFromRecord(current, now), date, now) {
			return errors.New("INVALID_TASK_OCCURRENCE")
		}
		found := false
		for _, child := range taskSubtasksFromRecord(current) {
			if child.ID == subtaskID {
				found = true
			}
		}
		if !found {
			return errors.New("TASK_SUBTASK_NOT_FOUND")
		}
		if err := setTaskSubtaskCompletion(tx, current, subtaskID, date, completed, now); err != nil {
			return err
		}
		return syncTaskParentCompletion(tx, current, date, now)
	})
	if err != nil {
		if err.Error() == "TASK_SUBTASK_NOT_FOUND" {
			return e.NotFoundError(serverText(locale, "common.notFound"), err)
		}
		if err.Error() == "INVALID_TASK_OCCURRENCE" {
			return e.BadRequestError(serverText(locale, "common.invalidRequestParameters"), err)
		}
		return e.InternalServerError(serverText(locale, "common.internalError"), err)
	}
	return apiEmptySuccessJSON(e, http.StatusOK)
}

func reconcileTaskSubtasks(app core.App, task *core.Record, now time.Time) error {
	valid := map[string]bool{}
	for _, child := range taskSubtasksFromRecord(task) {
		valid[child.ID] = true
	}
	params := dbx.Params{"user": task.GetString("user"), "task": task.Id}
	children, err := app.FindRecordsByFilter("task_subtask_completions", "user = {:user} && task = {:task}", "", 0, 0, params)
	if err != nil {
		return err
	}
	dates := map[string]bool{}
	for _, record := range children {
		dates[record.GetString("occurrenceDate")] = true
		if !valid[record.GetString("subtaskId")] {
			if err := app.Delete(record); err != nil {
				return err
			}
		}
	}
	parents, err := app.FindRecordsByFilter("task_completions", "user = {:user} && task = {:task}", "", 0, 0, params)
	if err != nil {
		return err
	}
	for _, record := range parents {
		dates[record.GetString("occurrenceDate")] = true
	}
	for date := range dates {
		if date < todayDateOnly(now, task.GetString("timezone")) {
			continue
		}
		if err := syncTaskParentCompletion(app, task, date, now); err != nil {
			return err
		}
	}
	return nil
}
