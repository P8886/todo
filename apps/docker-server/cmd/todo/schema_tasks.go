package main

import (
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tools/types"
)

func ensureTasksCollection(app core.App, users *core.Collection) error {
	existing, err := app.FindCollectionByNameOrId("tasks")
	backfillCalendarVisibility := err == nil && existing.Fields.GetByName("showInCalendar") == nil
	err = ensureCollection(app, "tasks", func(c *core.Collection) error {
		ownerRules(c)
		fields := []core.Field{
			userRelation(users),
			&core.TextField{Name: "title", Required: true, Max: 160},
			&core.TextField{Name: "notes", Max: 5000},
			&core.BoolField{Name: "enabled"},
			&core.BoolField{Name: "showInCalendar"},
			&core.JSONField{Name: "subtasks"},
			&core.TextField{Name: "timezone", Required: true, Max: 128},
			&core.TextField{Name: "reminderTime", Required: true, Max: 5, Pattern: `^([01]\d|2[0-3]):[0-5]\d$`},
			&core.SelectField{Name: "recurrenceType", Required: true, Values: []string{"none", "daily", "weekdays", "weekly", "monthly", "yearly", "custom-weekly"}},
			&core.JSONField{Name: "recurrenceConfig", MaxSize: 4096},
			&core.BoolField{Name: "repeatReminderEnabled"},
			&core.NumberField{Name: "repeatReminderIntervalMinutes", OnlyInt: true, Min: types.Pointer(1.0), Max: types.Pointer(1440.0)},
			&core.TextField{Name: "startDate", Required: true, Max: 10, Pattern: `^\d{4}-\d{2}-\d{2}$`},
			&core.TextField{Name: "endDate", Max: 10, Pattern: `^$|^\d{4}-\d{2}-\d{2}$`},
		}
		for _, field := range fields {
			if err := upsertField(c, field); err != nil {
				return err
			}
		}
		if err := ensureAutodates(c); err != nil {
			return err
		}
		c.AddIndex("idx_tasks_user_created", false, "user, created DESC, id DESC", "")
		c.AddIndex("idx_tasks_enabled_schedule", false, "enabled, reminderTime, id", "")
		return nil
	})
	if err != nil {
		return err
	}
	if backfillCalendarVisibility {
		_, err = app.DB().NewQuery("UPDATE tasks SET showInCalendar = true").Execute()
	}
	return err
}

func ensureTaskCompletionsCollection(app core.App, users *core.Collection) error {
	tasks, err := app.FindCollectionByNameOrId("tasks")
	if err != nil {
		return err
	}
	return ensureCollection(app, "task_completions", func(c *core.Collection) error {
		ownerRules(c)
		fields := []core.Field{
			userRelation(users),
			&core.RelationField{Name: "task", CollectionId: tasks.Id, CascadeDelete: true, MinSelect: 1, MaxSelect: 1, Required: true},
			&core.TextField{Name: "occurrenceDate", Required: true, Max: 10, Pattern: `^\d{4}-\d{2}-\d{2}$`},
			&core.TextField{Name: "completedAt", Required: true, Max: 40},
		}
		for _, field := range fields {
			if err := upsertField(c, field); err != nil {
				return err
			}
		}
		if err := ensureAutodates(c); err != nil {
			return err
		}
		c.AddIndex("idx_task_completions_task_occurrence_unique", true, "task, occurrenceDate", "")
		c.AddIndex("idx_task_completions_user_date", false, "user, occurrenceDate DESC, completedAt DESC", "")
		return nil
	})
}
