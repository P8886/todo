package workdaycalendar

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestBundledCalendar(t *testing.T) {
	days := New().ForYear(2026)
	for _, date := range []string{"2026-10-01", "2026-10-07", "2026-02-16"} {
		if workday, exists := days[date]; !exists || workday {
			t.Fatalf("%s must be a holiday", date)
		}
	}
	for _, date := range []string{"2026-10-10", "2026-09-20", "2026-02-28"} {
		if !days[date] {
			t.Fatalf("%s must be a makeup workday", date)
		}
	}
}

func TestDownloadedCalendarPersists(t *testing.T) {
	calls := 0
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls++
		_, _ = w.Write([]byte(`[{"type":"holiday","range":["2027-10-01","2027-10-07"]},{"type":"workingday","range":["2027-01-02"]}]`))
	}))
	defer server.Close()
	dir := t.TempDir()
	c := New()
	c.url = func(int) string { return server.URL }
	if err := c.Initialize(dir); err != nil {
		t.Fatal(err)
	}
	if !c.ForYear(2027)["2027-01-02"] {
		t.Fatal("missing makeup workday")
	}
	c.ForYear(2027)
	if calls != 1 {
		t.Fatalf("fetched %d times", calls)
	}
	restarted := New()
	if err := restarted.Initialize(dir); err != nil {
		t.Fatal(err)
	}
	if !restarted.ForYear(2027)["2027-01-02"] {
		t.Fatal("cache not restored")
	}
}

func TestUnavailableCalendarRetriesLater(t *testing.T) {
	calls := 0
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { calls++; w.WriteHeader(404) }))
	defer server.Close()
	c := New()
	c.url = func(int) string { return server.URL }
	c.ForYear(2027)
	c.ForYear(2027)
	if calls != 1 {
		t.Fatalf("unavailable year fetched %d times", calls)
	}
}
