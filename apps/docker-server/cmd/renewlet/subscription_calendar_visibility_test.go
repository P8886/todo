package main

import (
	"net/http"
	"strings"
	"testing"
)

func TestSubscriptionCalendarVisibilityRoutes(t *testing.T) {
	app := newSchemaTestApp(t)
	if err := ensureSchema(app); err != nil {
		t.Fatal(err)
	}
	registerRecordHooks(app)
	user, token := createRouteTestUser(t, app, "calendar-visibility-owner")
	record := createRouteTestSubscription(t, app, user.Id, map[string]interface{}{
		"name": "Visible renewal", "nextBillingDate": "2026-10-10", "status": "active",
	})
	calendarPath := "/api/app/subscriptions/calendar?from=2026-01-01&to=2027-01-01"
	calendar := serveTestRequest(t, app, http.MethodGet, calendarPath, "", token)
	if calendar.Code != http.StatusOK || !strings.Contains(calendar.Body.String(), record.Id) {
		t.Fatalf("default-visible subscription missing: %d %s", calendar.Code, calendar.Body.String())
	}
	path := "/api/app/subscriptions/" + record.Id
	hide := serveTestRequest(t, app, http.MethodPatch, path, `{"showInCalendar":false}`, token)
	if hide.Code != http.StatusOK || !strings.Contains(hide.Body.String(), `"showInCalendar":false`) {
		t.Fatalf("calendar preference not saved: %d %s", hide.Code, hide.Body.String())
	}
	calendar = serveTestRequest(t, app, http.MethodGet, calendarPath, "", token)
	if calendar.Code != http.StatusOK || strings.Contains(calendar.Body.String(), record.Id) {
		t.Fatalf("hidden subscription is still on calendar: %d %s", calendar.Code, calendar.Body.String())
	}
	analytics := serveTestRequest(t, app, http.MethodGet, "/api/app/subscriptions/analytics", "", token)
	if analytics.Code != http.StatusOK || !strings.Contains(analytics.Body.String(), record.Id) {
		t.Fatalf("calendar preference removed subscription from analytics: %d %s", analytics.Code, analytics.Body.String())
	}
	rename := serveTestRequest(t, app, http.MethodPatch, path, `{"name":"Renamed renewal"}`, token)
	if rename.Code != http.StatusOK || !strings.Contains(rename.Body.String(), `"showInCalendar":false`) {
		t.Fatalf("editing another field reset calendar preference: %d %s", rename.Code, rename.Body.String())
	}
	show := serveTestRequest(t, app, http.MethodPatch, path, `{"showInCalendar":true}`, token)
	if show.Code != http.StatusOK {
		t.Fatal(show.Body.String())
	}
	calendar = serveTestRequest(t, app, http.MethodGet, calendarPath, "", token)
	if calendar.Code != http.StatusOK || !strings.Contains(calendar.Body.String(), record.Id) {
		t.Fatalf("restored subscription missing: %d %s", calendar.Code, calendar.Body.String())
	}
}
