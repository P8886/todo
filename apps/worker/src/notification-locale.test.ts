import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { accountNotificationLocale, notificationLocaleForRequest, notificationLocaleStatement } from "./notification-locale";
import type { Env } from "./types";

describe("notification language", () => {
  it("follows the first browser language while respecting an explicit preference", () => {
    const request = new Request("https://todo.example/api/app/settings", {
      headers: { "accept-language": "zh-TW,zh;q=0.9,en;q=0.8", "x-renewlet-locale": "en-US" },
    });
    expect(notificationLocaleForRequest(request, "auto")).toBe("zh-CN");
    expect(notificationLocaleForRequest(request, "en-US")).toBe("en-US");
    request.headers.set("accept-language", "en-GB,en;q=0.9,zh;q=0.8");
    expect(notificationLocaleForRequest(request, "auto")).toBe("en-US");
    request.headers.set("accept-language", "fr-FR,zh-CN;q=0.9");
    expect(notificationLocaleForRequest(request, "auto")).toBe("en-US");
  });

  it("uses only the current account's saved language for scheduled notifications", async () => {
    const first = vi.fn().mockResolvedValue({ notification_locale: "zh-CN" });
    const bind = vi.fn().mockReturnValue({ first });
    const prepare = vi.fn().mockReturnValue({ bind });
    const env = { DB: { prepare } } as unknown as Env;
    expect(await accountNotificationLocale(env, "user-a", "auto")).toBe("zh-CN");
    expect(bind).toHaveBeenLastCalledWith("user-a");
    expect(await accountNotificationLocale(env, "user-a", "en-US")).toBe("en-US");
    expect(prepare).toHaveBeenCalledTimes(1);
    first.mockResolvedValue({ notification_locale: "en-US" });
    expect(await accountNotificationLocale(env, "user-b", "auto")).toBe("en-US");
    expect(bind).toHaveBeenLastCalledWith("user-b");
    first.mockResolvedValue(null);
    expect(await accountNotificationLocale(env, "new-user", "auto")).toBe("en-US");
  });

  it("migrates and changes the private language marker without modifying settings JSON", () => {
    const db = new DatabaseSync(":memory:");
    try {
      db.exec("CREATE TABLE settings (user_id TEXT PRIMARY KEY, settings_json TEXT NOT NULL)");
      db.prepare("INSERT INTO settings VALUES (?, ?)").run("user-a", '{"localePreference":"auto"}');
      db.exec(readFileSync(new URL("../migrations/0050_notification_locale.sql", import.meta.url), "utf8"));
      const env = { DB: { prepare: (sql: string) => ({ bind: (...values: string[]) => ({ run: () => db.prepare(sql).run(...values) }) }) } } as unknown as Env;
      notificationLocaleStatement(env, "user-a", "zh-CN").run();
      expect(db.prepare("SELECT * FROM settings").get()).toMatchObject({
        notification_locale: "zh-CN", settings_json: '{"localePreference":"auto"}',
      });
      notificationLocaleStatement(env, "user-a", "en-US").run();
      expect(db.prepare("SELECT notification_locale FROM settings").get()).toMatchObject({ notification_locale: "en-US" });
      expect(() => db.prepare("UPDATE settings SET notification_locale = ?").run("fr-FR")).toThrow();
    } finally {
      db.close();
    }
  });
});
