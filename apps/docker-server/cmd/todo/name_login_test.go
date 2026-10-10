package main

import (
	"net/http"
	"testing"
)

func TestNameLoginAndEmailLogin(t *testing.T) {
	app := newSchemaTestApp(t)
	if err := ensureSchema(app); err != nil {
		t.Fatal(err)
	}
	registerRecordHooks(app)
	_, err := createUser(app, "测试管理员", "name-login@example.invalid", "password123", "admin")
	if err != nil {
		t.Fatal(err)
	}
	for _, body := range []string{
		`{"name":"测试管理员","password":"password123"}`,
		`{"email":"name-login@example.invalid","password":"password123"}`,
	} {
		response := serveTestRequest(t, app, http.MethodPost, "/api/app/auth/login", body, "")
		if response.Code != http.StatusOK {
			t.Fatalf("expected login 200, got %d: %s", response.Code, response.Body.String())
		}
		if len(response.Result().Cookies()) == 0 {
			t.Fatal("successful login did not issue cookies")
		}
	}
	for _, body := range []string{
		`{"name":"测试管理员","password":"incorrect-password"}`,
		`{"name":"不存在的名称","password":"password123"}`,
		`{"name":"测试管理员","email":"name-login@example.invalid","password":"password123"}`,
	} {
		response := serveTestRequest(t, app, http.MethodPost, "/api/app/auth/login", body, "")
		if response.Code != http.StatusBadRequest {
			t.Fatalf("expected rejected login 400, got %d: %s", response.Code, response.Body.String())
		}
	}
}

func TestNameLoginDoesNotChooseBetweenDuplicateNames(t *testing.T) {
	app := newSchemaTestApp(t)
	if err := ensureSchema(app); err != nil {
		t.Fatal(err)
	}
	registerRecordHooks(app)
	for _, email := range []string{"duplicate-one@example.invalid", "duplicate-two@example.invalid"} {
		if _, err := createUser(app, "同名用户", email, "password123", "user"); err != nil {
			t.Fatal(err)
		}
	}
	response := serveTestRequest(t, app, http.MethodPost, "/api/app/auth/login", `{"name":"同名用户","password":"password123"}`, "")
	if response.Code != http.StatusBadRequest {
		t.Fatalf("ambiguous name should be rejected, got %d", response.Code)
	}
	response = serveTestRequest(t, app, http.MethodPost, "/api/app/auth/login", `{"email":"duplicate-one@example.invalid","password":"password123"}`, "")
	if response.Code != http.StatusOK {
		t.Fatalf("email login should remain available, got %d: %s", response.Code, response.Body.String())
	}
}
