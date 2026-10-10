package main

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tools/types"
)

type taskBackup struct {
	SubtaskCompletions []taskSubtaskCompletionAPI `json:"subtaskCompletions"`
	Tasks       []taskAPI           `json:"tasks"`
	Completions []taskCompletionAPI `json:"completions"`
}

// Legacy backups keep tasks visible and start with empty subtask lists.
func (backup *taskBackup) UnmarshalJSON(data []byte) error {
	type backupAlias taskBackup
	var raw struct {
		Tasks []json.RawMessage `json:"tasks"`
	}
	if err := json.Unmarshal(data, &raw); err != nil {
		return err
	}
	value := backupAlias{SubtaskCompletions: []taskSubtaskCompletionAPI{}}
	if raw.Tasks != nil {
		value.Tasks = make([]taskAPI, len(raw.Tasks))
		for i := range value.Tasks {
			value.Tasks[i].ShowInCalendar = true
			value.Tasks[i].Subtasks = []taskSubtask{}
		}
	}
	decoder := json.NewDecoder(bytes.NewReader(data))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&value); err != nil {
		return err
	}
	*backup = taskBackup(value)
	return nil
}

func readTaskBackup(app core.App, userID string) (taskBackup, error) {
	result := taskBackup{Tasks: []taskAPI{}, Completions: []taskCompletionAPI{}, SubtaskCompletions: []taskSubtaskCompletionAPI{}}
	err := app.RunInTransaction(func(tx core.App) error {
		tasks, err := tx.FindRecordsByFilter("tasks", "user = {:user}", "id", 0, 0, dbx.Params{"user": userID})
		if err != nil {
			return err
		}
		titles := map[string]string{}
		for _, task := range tasks {
			result.Tasks = append(result.Tasks, taskAPIFromRecord(task, time.Now().UTC()))
			titles[task.Id] = task.GetString("title")
		}
		completions, err := tx.FindRecordsByFilter("task_completions", "user = {:user}", "-occurrenceDate,id", 0, 0, dbx.Params{"user": userID})
		if err != nil {
			return err
		}
		for _, completion := range completions {
			title, ok := titles[completion.GetString("task")]
			if !ok {
				return errors.New("TASK_COMPLETION_OWNER_INVALID")
			}
			result.Completions = append(result.Completions, taskCompletionAPIFromRecord(completion, title))
		}
		children, err := tx.FindRecordsByFilter("task_subtask_completions", "user = {:user}", "id", 0, 0, dbx.Params{"user": userID})
		if err != nil {
			return err
		}
		for _, child := range children {
			result.SubtaskCompletions = append(result.SubtaskCompletions, taskSubtaskCompletionFromRecord(child))
		}
		return nil
	})
	return result, err
}

func validateTaskBackup(backup *taskBackup) error {
	if backup == nil {
		return nil
	}
	if backup.Tasks == nil || backup.Completions == nil || backup.SubtaskCompletions == nil {
		return errors.New("TASK_BACKUP_ARRAYS_REQUIRED")
	}
	ids := map[string]bool{}
	for _, task := range backup.Tasks {
		if task.ID == "" || len(task.ID) > 256 || ids[task.ID] {
			return errors.New("TASK_BACKUP_ID_INVALID")
		}
		ids[task.ID] = true
		if task.Subtasks == nil {
			return errors.New("TASK_SUBTASKS_REQUIRED")
		}
		if err := validateTaskSubtasks(task.Subtasks); err != nil {
			return err
		}
		if strings.TrimSpace(task.Title) == "" || utf8.RuneCountInString(task.Title) > 160 ||
			(task.Notes != nil && utf8.RuneCountInString(*task.Notes) > 5000) ||
			!isValidDateOnly(task.StartDate) || !isValidLocalTime(task.ReminderTime) || !validTaskRecurrenceType(task.RecurrenceType) ||
			task.RepeatReminderIntervalMinutes < 1 || task.RepeatReminderIntervalMinutes > 1440 {
			return errors.New("TASK_BACKUP_FIELDS_INVALID")
		}
		if task.EndDate != nil && (!isValidDateOnly(*task.EndDate) || *task.EndDate < task.StartDate) {
			return errors.New("TASK_BACKUP_DATES_INVALID")
		}
		if task.Timezone == "" || len(task.Timezone) > 128 {
			return errors.New("TASK_BACKUP_TIMEZONE_INVALID")
		}
		if _, err := time.LoadLocation(task.Timezone); err != nil {
			return err
		}
		days := map[int]bool{}
		for _, day := range task.RecurrenceConfig.Weekdays {
			if day < 1 || day > 7 || days[day] {
				return errors.New("TASK_BACKUP_WEEKDAYS_INVALID")
			}
			days[day] = true
		}
		if task.RecurrenceConfig.Weekdays == nil || (task.RecurrenceType == "custom-weekly" && len(days) == 0) {
			return errors.New("TASK_BACKUP_WEEKDAYS_INVALID")
		}
		if err := validateTaskMultiDates(task.RecurrenceConfig); err != nil {
			return err
		}
		if !validLunarTaskRule(task.RecurrenceType, task.RecurrenceConfig) {
			return errors.New("TASK_LUNAR_RULE_INVALID")
		}
		if _, err := time.Parse(time.RFC3339Nano, task.CreatedAt); err != nil {
			return err
		}
		if _, err := time.Parse(time.RFC3339Nano, task.UpdatedAt); err != nil {
			return err
		}
	}
	childIDs := map[string]map[string]bool{}
	for _, task := range backup.Tasks {
		childIDs[task.ID] = map[string]bool{}
		for _, child := range task.Subtasks {
			childIDs[task.ID][child.ID] = true
		}
	}
	childOccurrences := map[string]bool{}
	for _, completion := range backup.SubtaskCompletions {
		keyBytes, _ := json.Marshal([]string{completion.TaskID, completion.SubtaskID, completion.OccurrenceDate})
		key := string(keyBytes)
		if !childIDs[completion.TaskID][completion.SubtaskID] || childOccurrences[key] || !isValidDateOnly(completion.OccurrenceDate) {
			return errors.New("TASK_SUBTASK_COMPLETION_INVALID")
		}
		childOccurrences[key] = true
		if _, err := time.Parse(time.RFC3339Nano, completion.CompletedAt); err != nil {
			return err
		}
		if _, err := time.Parse(time.RFC3339Nano, completion.CreatedAt); err != nil {
			return err
		}
	}
	occurrences := map[string]bool{}
	for _, completion := range backup.Completions {
		key := completion.TaskID + ":" + completion.OccurrenceDate
		if !ids[completion.TaskID] || occurrences[key] || !isValidDateOnly(completion.OccurrenceDate) {
			return errors.New("TASK_BACKUP_COMPLETION_INVALID")
		}
		occurrences[key] = true
		if _, err := time.Parse(time.RFC3339Nano, completion.CompletedAt); err != nil {
			return err
		}
		if _, err := time.Parse(time.RFC3339Nano, completion.CreatedAt); err != nil {
			return err
		}
	}
	return nil
}

func importedTaskID(userID, sourceID string) string {
	digest := sha256.Sum256([]byte("task-import:" + userID + ":" + sourceID))
	return hex.EncodeToString(digest[:])[:15]
}

// Called inside the import transaction. Skip preserves the complete existing task;
// replace restores only matching tasks and their occurrence completion snapshot.
func applyImportedTasks(app core.App, userID string, backup *taskBackup, mode string) error {
	if backup == nil {
		return nil
	}
	if err := validateTaskBackup(backup); err != nil {
		return err
	}
	tasks, err := app.FindRecordsByFilter("tasks", "user = {:user}", "", 0, 0, dbx.Params{"user": userID})
	if err != nil {
		return err
	}
	owned := map[string]*core.Record{}
	for _, task := range tasks {
		owned[task.Id] = task
	}
	collection, err := app.FindCollectionByNameOrId("tasks")
	if err != nil {
		return err
	}
	completionCollection, err := app.FindCollectionByNameOrId("task_completions")
	if err != nil {
		return err
	}
	mapping := map[string]string{}
	for _, task := range backup.Tasks {
		id := task.ID
		if owned[id] == nil {
			id = importedTaskID(userID, task.ID)
		}
		record := owned[id]
		if record != nil && mode == "skip" {
			continue
		}
		if record == nil {
			record = core.NewRecord(collection)
			record.Id = id
		}
		record.Set("user", userID)
		record.Set("title", strings.TrimSpace(task.Title))
		record.Set("notes", task.Notes)
		record.Set("enabled", task.Enabled)
		record.Set("showInCalendar", task.ShowInCalendar)
		record.Set("subtasks", task.Subtasks)
		record.Set("timezone", task.Timezone)
		record.Set("reminderTime", task.ReminderTime)
		record.Set("recurrenceType", task.RecurrenceType)
		record.Set("recurrenceConfig", task.RecurrenceConfig)
		record.Set("repeatReminderEnabled", task.RepeatReminderEnabled)
		record.Set("repeatReminderIntervalMinutes", task.RepeatReminderIntervalMinutes)
		record.Set("startDate", task.StartDate)
		record.Set("endDate", task.EndDate)
		// Validated above; write original metadata after PocketBase autodate hooks.
		createdAt, _ := types.ParseDateTime(task.CreatedAt)
		updatedAt, _ := types.ParseDateTime(task.UpdatedAt)
		if err := app.Save(record); err != nil {
			return err
		}
		if _, err := app.DB().NewQuery("UPDATE tasks SET created = {:created}, updated = {:updated} WHERE user = {:user} AND id = {:id}").Bind(dbx.Params{
			"created": createdAt, "updated": updatedAt, "user": userID, "id": id,
		}).Execute(); err != nil {
			return err
		}
		if _, err := app.DB().NewQuery("DELETE FROM task_completions WHERE user = {:user} AND task = {:task}").Bind(dbx.Params{"user": userID, "task": id}).Execute(); err != nil {
			return err
		}
		if _, err := app.DB().NewQuery("DELETE FROM task_subtask_completions WHERE user = {:user} AND task = {:task}").Bind(dbx.Params{"user": userID, "task": id}).Execute(); err != nil {
			return err
		}
		mapping[task.ID] = id
	}
	childCollection, err := app.FindCollectionByNameOrId("task_subtask_completions")
	if err != nil {
		return err
	}
	for _, completion := range backup.SubtaskCompletions {
		id, ok := mapping[completion.TaskID]
		if !ok {
			continue
		}
		record := core.NewRecord(childCollection)
		record.Set("user", userID)
		record.Set("task", id)
		record.Set("subtaskId", completion.SubtaskID)
		record.Set("occurrenceDate", completion.OccurrenceDate)
		record.Set("completedAt", completion.CompletedAt)
		createdAt, _ := types.ParseDateTime(completion.CreatedAt)
		record.SetRaw("created", createdAt)
		if err := app.Save(record); err != nil {
			return err
		}
	}
	for _, completion := range backup.Completions {
		id, ok := mapping[completion.TaskID]
		if !ok {
			continue
		}
		record := core.NewRecord(completionCollection)
		record.Set("user", userID)
		record.Set("task", id)
		record.Set("occurrenceDate", completion.OccurrenceDate)
		record.Set("completedAt", completion.CompletedAt)
		createdAt, _ := types.ParseDateTime(completion.CreatedAt)
		record.SetRaw("created", createdAt)
		if err := app.Save(record); err != nil {
			return err
		}
	}
	return nil
}
