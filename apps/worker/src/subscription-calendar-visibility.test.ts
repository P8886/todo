import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, it, vi } from "vitest";
import { openDerivedStateDatabase, subscriptionRow, USER_ID } from "./subscription-d1-test-support";
import { createSubscription, updateSubscription } from "./subscriptions";
import { readSubscriptionAnalytics, readSubscriptionCalendar, readSubscriptionExport } from "./subscription-collections";
import { toApiSubscription } from "./db";
import { subscriptionResponseSchema, subscriptionsCalendarResponseSchema, subscriptionsAnalyticsResponseSchema, subscriptionsExportResponseSchema } from "@renewlet/shared/schemas/subscriptions";

vi.mock("./auth", () => ({ requireAuth: async () => ({ user: { id: USER_ID } }) }));

it("defaults existing and new subscriptions to visible and preserves an explicit calendar preference", async () => {
  const { db, env } = openDerivedStateDatabase();
  try {
    const { id, createdAt, updatedAt, showInCalendar, ...body } = toApiSubscription(subscriptionRow("draft"));
    const created = await createSubscription(new Request("https://example.test", { method: "POST", body: JSON.stringify(body) }), env);
    const subscription = subscriptionResponseSchema.parse(await created.json()).data.subscription;
    expect(subscription.showInCalendar).toBe(true);
    db.exec("ALTER TABLE subscriptions DROP COLUMN calendar_hidden");
    db.exec(readFileSync(resolve(import.meta.dirname, "../migrations/0047_subscription_calendar_visibility.sql"), "utf8"));
    expect(db.prepare("SELECT calendar_hidden FROM subscriptions WHERE id = ?").get(subscription.id)?.["calendar_hidden"]).toBe(0);

    const patch = (value: unknown) => updateSubscription(new Request("https://example.test", { method: "PATCH", body: JSON.stringify(value) }), env, subscription.id);
    await patch({ showInCalendar: false });
    await patch({ name: "Renamed subscription" });
    const calendarRequest = new Request("https://example.test/api/app/subscriptions/calendar?from=2020-01-01&to=2099-12-31");
    const calendar = subscriptionsCalendarResponseSchema.parse(await (await readSubscriptionCalendar(calendarRequest, env)).json());
    expect(calendar.data.subscriptions).toEqual([]);
    const analytics = subscriptionsAnalyticsResponseSchema.parse(await (await readSubscriptionAnalytics(new Request("https://example.test"), env)).json());
    expect(analytics.data.subscriptions).toHaveLength(1);
    expect(analytics.data.subscriptions[0]?.showInCalendar).toBe(false);
    const backup = subscriptionsExportResponseSchema.parse(await (await readSubscriptionExport(new Request("https://example.test"), env)).json());
    expect(backup.data.subscriptions[0]?.showInCalendar).toBe(false);
    await patch({ showInCalendar: true });
    expect(subscriptionsCalendarResponseSchema.parse(await (await readSubscriptionCalendar(calendarRequest, env)).json()).data.subscriptions).toHaveLength(1);
  } finally {
    db.close();
  }
});
