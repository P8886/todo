// Package workdaycalendar loads China's published holiday and makeup-workday exceptions.
package workdaycalendar

import (
	"bytes"
	_ "embed"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"sync"
	"time"
)

//go:embed china-workdays.json
var snapshot []byte

type entry struct {
	Type  string   `json:"type"`
	Range []string `json:"range"`
}

type cachedYear struct {
	Days       map[string]bool `json:"days"`
	RetryAfter time.Time       `json:"retryAfter"`
}

type Calendar struct {
	mu     sync.Mutex
	years  map[int]cachedYear
	path   string
	client *http.Client
	url    func(int) string
}

var Default = New()

func New() *Calendar {
	c := &Calendar{years: map[int]cachedYear{}, client: &http.Client{Timeout: 3 * time.Second},
		url: func(year int) string {
			return fmt.Sprintf("https://raw.githubusercontent.com/bastengao/chinese-holidays-data/master/data/%d.json", year)
		}}
	var data map[string]json.RawMessage
	if err := json.Unmarshal(bytes.TrimPrefix(snapshot, []byte{0xef, 0xbb, 0xbf}), &data); err != nil {
		panic(err)
	}
	for key, raw := range data {
		year, _ := strconv.Atoi(key)
		days, err := parse(raw, year)
		if err != nil {
			panic(err)
		}
		c.years[year] = cachedYear{Days: days}
	}
	return c
}

// Initialize restores downloaded calendars from the server's persistent data directory.
func (c *Calendar) Initialize(dataDir string) error {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.path = filepath.Join(dataDir, "china-workday-calendar.json")
	data, err := os.ReadFile(c.path)
	if os.IsNotExist(err) {
		return nil
	}
	if err != nil {
		return err
	}
	var cached map[int]cachedYear
	if err := json.Unmarshal(data, &cached); err != nil {
		return err
	}
	for year, value := range cached {
		if _, bundled := c.years[year]; bundled {
			continue
		}
		if value.Days != nil && !validDays(value.Days, year) {
			continue
		}
		c.years[year] = value
	}
	return nil
}

// ForYear returns a copy; unavailable years fall back to weekdays and retry daily.
func (c *Calendar) ForYear(year int) map[string]bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	if year < 2000 || year > 2100 {
		return nil
	}
	value, found := c.years[year]
	if !found || value.Days == nil && !time.Now().Before(value.RetryAfter) {
		days, err := c.fetch(year)
		value = cachedYear{Days: days}
		if err != nil {
			value.RetryAfter = time.Now().Add(24 * time.Hour)
		}
		c.years[year] = value
		if c.path != "" {
			data, err := json.Marshal(c.years)
			if err == nil {
				// Atomic replacement keeps a restart from reading a partially written calendar.
				if err = os.WriteFile(c.path+".tmp", data, 0600); err == nil {
					_ = os.Rename(c.path+".tmp", c.path)
				}
			}
		}
	}
	result := make(map[string]bool, len(value.Days))
	for date, workday := range value.Days {
		result[date] = workday
	}
	return result
}

func (c *Calendar) fetch(year int) (map[string]bool, error) {
	response, err := c.client.Get(c.url(year))
	if err != nil {
		return nil, err
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("holiday calendar HTTP %d", response.StatusCode)
	}
	data, err := io.ReadAll(io.LimitReader(response.Body, 65537))
	if err != nil {
		return nil, err
	}
	if len(data) > 65536 {
		return nil, fmt.Errorf("holiday response too large")
	}
	return parse(data, year)
}

func validDays(days map[string]bool, year int) bool {
	holiday, exists := days[fmt.Sprintf("%d-10-01", year)]
	if !exists || holiday {
		return false
	}
	for key := range days {
		date, err := time.Parse("2006-01-02", key)
		if err != nil || date.Year() != year {
			return false
		}
	}
	return true
}

func parse(data []byte, year int) (map[string]bool, error) {
	var entries []entry
	if err := json.Unmarshal(data, &entries); err != nil {
		return nil, err
	}
	if len(entries) == 0 || len(entries) > 100 {
		return nil, fmt.Errorf("invalid holiday calendar")
	}
	days := map[string]bool{}
	for _, e := range entries {
		if len(e.Range) < 1 || len(e.Range) > 2 || e.Type != "holiday" && e.Type != "workingday" {
			return nil, fmt.Errorf("invalid holiday entry")
		}
		first, err := time.Parse("2006-01-02", e.Range[0])
		if err != nil || first.Year() != year {
			return nil, fmt.Errorf("invalid holiday range")
		}
		last := first
		if len(e.Range) == 2 {
			last, err = time.Parse("2006-01-02", e.Range[1])
			if err != nil || last.Year() != year || last.Before(first) {
				return nil, fmt.Errorf("invalid holiday range")
			}
		}
		for date := first; !date.After(last); date = date.AddDate(0, 0, 1) {
			key, workday := date.Format("2006-01-02"), e.Type == "workingday"
			if previous, exists := days[key]; exists && previous != workday {
				return nil, fmt.Errorf("conflicting holiday entries")
			}
			days[key] = workday
		}
	}
	if !validDays(days, year) {
		return nil, fmt.Errorf("incomplete holiday calendar")
	}
	return days, nil
}
