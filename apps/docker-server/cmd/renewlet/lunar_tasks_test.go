package main

import "testing"

func TestLunarTaskRecurrence(t *testing.T) {
	task := taskAPI{StartDate: "2025-01-01", RecurrenceType: "yearly", RecurrenceConfig: taskRecurrenceConfig{Weekdays: []int{}, Calendar: "lunar", YearDates: []string{"01-01"}}}
	if nextTaskOccurrenceDate(task, "2026-02-18", true) != "2027-02-06" {
		t.Fatal("lunar new year must follow the official calendar")
	}
	task.RecurrenceType = "monthly"
	task.RecurrenceConfig.YearDates = nil
	task.RecurrenceConfig.MonthDays = []int{30}
	task.RecurrenceConfig.MissingDatePolicy = "skip"
	if isTaskOccurrenceOnDate(task, "2026-04-16") {
		t.Fatal("skip must not send on the 29th")
	}
	if !isTaskOccurrenceOnDate(task, "2026-03-18") {
		t.Fatal("must send on an existing 30th")
	}
	task.RecurrenceConfig.MissingDatePolicy = "nearest"
	if !isTaskOccurrenceOnDate(task, "2026-04-16") {
		t.Fatal("nearest must use the 29th in a short month")
	}
	if isTaskOccurrenceOnDate(task, "2026-04-17") {
		t.Fatal("fallback must not spill into the next month")
	}
	task.RecurrenceType = "yearly"
	task.RecurrenceConfig.MonthDays = nil
	task.RecurrenceConfig.YearDates = []string{"06L-01"}
	if !isTaskOccurrenceOnDate(task, "2025-07-25") || !isTaskOccurrenceOnDate(task, "2026-07-14") {
		t.Fatal("leap month and regular-month fallback must match")
	}
	task.RecurrenceConfig.MissingDatePolicy = "skip"
	if isTaskOccurrenceOnDate(task, "2026-07-14") {
		t.Fatal("missing leap month must be skipped")
	}
	if next := nextTaskOccurrenceDate(task, "2025-07-26", true); next == "" || next < "2035-07-26" {
		t.Fatalf("next leap month must remain discoverable beyond ten years: %s", next)
	}
	config := taskRecurrenceConfig{Weekdays: []int{}, Calendar: "lunar", YearDates: []string{"02-30"}, MissingDatePolicy: "nearest"}
	if err := validateTaskMultiDates(config); err != nil {
		t.Fatal(err)
	}
	if normalizeTaskRecurrenceConfig(config).Calendar != "lunar" {
		t.Fatal("normalization must retain calendar")
	}
	config.MissingDatePolicy = ""
	if validLunarTaskRule("yearly", config) {
		t.Fatal("missing date policy must be selected explicitly")
	}
}
