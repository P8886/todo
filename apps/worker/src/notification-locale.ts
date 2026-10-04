import type { LocalePreference } from "@renewlet/shared/i18n-config";
import { accountContentLocale, normalizeServerLocale, requestLocale, type AppLocale } from "./server-i18n";
import type { Env } from "./types";

/** 明确选择优先；auto 使用浏览器第一首选语言，不受上次账号语言缓存影响。 */
export function notificationLocaleForRequest(request: Request, preference: LocalePreference): AppLocale {
  if (preference !== "auto") return accountContentLocale(preference);
  const browserLanguages = request.headers.get("accept-language");
  if (!browserLanguages) return requestLocale(request);
  return normalizeServerLocale(browserLanguages.replace(/[,;].*$/, ""));
}

export function notificationLocaleStatement(env: Env, userId: string, locale: AppLocale): D1PreparedStatement {
  return env.DB.prepare("UPDATE settings SET notification_locale = ? WHERE user_id = ? AND notification_locale IS NOT ?")
    .bind(locale, userId, locale);
}

/** 通知语言独立于公开 settings JSON，沿用原来的设置与备份接口字段。 */
export async function accountNotificationLocale(env: Env, userId: string, preference: LocalePreference): Promise<AppLocale> {
  if (preference !== "auto") return accountContentLocale(preference);
  const row = await env.DB.prepare("SELECT notification_locale FROM settings WHERE user_id = ? LIMIT 1")
    .bind(userId).first<{ notification_locale: AppLocale | null }>();
  return normalizeServerLocale(row?.notification_locale);
}
