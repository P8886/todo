package main

import (
	"fmt"
	"strconv"
	"strings"
	"time"

	"github.com/6tail/lunar-go/calendar"
)

func lunarTaskDate(date time.Time) *calendar.Lunar {
	return calendar.NewSolarFromYmd(date.Year(), int(date.Month()), date.Day()).GetLunar()
}

func lunarTaskYearDate(date time.Time) string {
	lunar := lunarTaskDate(date)
	month := lunar.GetMonth()
	leap := ""
	if month < 0 {
		month = -month
		leap = "L"
	}
	return fmt.Sprintf("%02d%s-%02d", month, leap, lunar.GetDay())
}

func validTaskYearDate(value string, lunar bool) bool {
	if !lunar {
		return isValidDateOnly("2000-" + value)
	}
	parts := strings.Split(value, "-")
	if len(parts) != 2 || len(parts[1]) != 2 {
		return false
	}
	monthCode := strings.TrimSuffix(parts[0], "L")
	if len(monthCode) != 2 {
		return false
	}
	month, monthErr := strconv.Atoi(monthCode)
	day, dayErr := strconv.Atoi(parts[1])
	return monthErr == nil && dayErr == nil && month >= 1 && month <= 12 && day >= 1 && day <= 30
}

func validLunarTaskRule(recurrence string, config taskRecurrenceConfig) bool {
	if config.Calendar != "lunar" {
		return config.Calendar == ""
	}
	if recurrence != "monthly" && recurrence != "yearly" {
		return false
	}
	if config.MissingDatePolicy != "" {
		return config.MissingDatePolicy == "skip" || config.MissingDatePolicy == "nearest"
	}
	if recurrence == "monthly" && len(config.MonthDays) > 0 {
		for _, day := range config.MonthDays {
			if day == 30 {
				return false
			}
		}
		return true
	}
	if recurrence == "yearly" && len(config.YearDates) > 0 {
		for _, date := range config.YearDates {
			if strings.HasSuffix(date, "-30") || strings.Contains(date, "L") {
				return false
			}
		}
		return true
	}
	return false
}

func isLunarTaskOccurrence(task taskAPI, current, start time.Time) bool {
	lunar := lunarTaskDate(current)
	nearest := task.RecurrenceConfig.MissingDatePolicy == "nearest"
	matchesDay := func(day int) bool {
		if lunar.GetDay() == day {
			return true
		}
		return nearest && day == 30 && lunar.GetDay() == 29 &&
			calendar.NewLunarMonthFromYm(lunar.GetYear(), lunar.GetMonth()).GetDayCount() == 29
	}
	if task.RecurrenceType == "monthly" {
		days := task.RecurrenceConfig.MonthDays
		if len(days) == 0 {
			days = []int{lunarTaskDate(start).GetDay()}
		}
		for _, day := range days {
			if matchesDay(day) {
				return true
			}
		}
		return false
	}
	dates := task.RecurrenceConfig.YearDates
	if len(dates) == 0 {
		dates = []string{lunarTaskYearDate(start)}
	}
	for _, date := range dates {
		parts := strings.Split(date, "-")
		month, _ := strconv.Atoi(strings.TrimSuffix(parts[0], "L"))
		day, _ := strconv.Atoi(parts[1])
		leap := strings.HasSuffix(parts[0], "L")
		targetMonth := month
		if leap {
			targetMonth = -month
		}
		if !matchesDay(day) {
			continue
		}
		if lunar.GetMonth() == targetMonth {
			return true
		}
		if leap && nearest && lunar.GetMonth() == month && calendar.NewLunarYear(lunar.GetYear()).GetLeapMonth() != month {
			return true
		}
	}
	return false
}

func nextLunarTaskOccurrenceDate(task taskAPI, fromDate string, inclusive bool) string {
	startDate := fromDate
	if startDate < task.StartDate {
		startDate = task.StartDate
	}
	if task.EndDate != nil && startDate > *task.EndDate {
		return ""
	}
	start, err := time.Parse("2006-01-02", startDate)
	if err != nil {
		return ""
	}
	anchor, err := time.Parse("2006-01-02", task.StartDate)
	if err != nil {
		return ""
	}
	lastYear := 9999
	if task.EndDate != nil {
		end, err := time.Parse("2006-01-02", *task.EndDate)
		if err != nil {
			return ""
		}
		lastYear = lunarTaskDate(end).GetYear()
	}
	for year := lunarTaskDate(start).GetYear(); year <= lastYear; year++ {
		months := calendar.NewLunarYear(year).GetMonthsInYear()
		for item := months.Front(); item != nil; item = item.Next() {
			month := item.Value.(*calendar.LunarMonth)
			for day := 1; day <= month.GetDayCount(); day++ {
				date := calendar.NewSolarFromJulianDay(month.GetFirstJulianDay() + float64(day-1)).ToYmd()
				if date < startDate || !inclusive && date == fromDate || task.EndDate != nil && date > *task.EndDate {
					continue
				}
				current, err := time.Parse("2006-01-02", date)
				if err == nil && isLunarTaskOccurrence(task, current, anchor) {
					return date
				}
			}
		}
	}
	return ""
}
