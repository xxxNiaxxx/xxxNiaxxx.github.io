import { expect, it } from "vitest";
import { db } from "@/lib/db";
import { browserEvent, calendarAnalytics, pruneCalendarEvents, recordCalendarEvent } from "@/lib/services/calendar-analytics";
import { createTenant, resetDatabase } from "./helpers";

it("rejects forged outcomes and free text in browser reports", () => {
  expect(browserEvent.safeParse({ stage: "connected" }).success).toBe(false);
  expect(browserEvent.safeParse({ stage: "view", url: "private" }).success).toBe(false);
  expect(browserEvent.safeParse({ stage: "select", platform: "private" }).success).toBe(false);
});

it("counts people separately from attempts, excluding demo and expired data", async () => {
  await resetDatabase();
  const ctx = await createTenant();
  const demo = await createTenant("demo");
  await db.organization.update({ where: { id: demo.organizationId }, data: { isDemo: true } });
  await recordCalendarEvent(demo, "submit", "AIRBNB");
  await recordCalendarEvent(ctx, "view");
  await db.calendarEvent.updateMany({ where: { stage: "view" }, data: { createdAt: new Date(0) } });
  await recordCalendarEvent(ctx, "submit", "AIRBNB");
  await recordCalendarEvent(ctx, "submit", "AIRBNB");
  await recordCalendarEvent(ctx, "connected", "AIRBNB");
  await recordCalendarEvent(ctx, "invalid", "private");
  const viewer = await createTenant("viewer");
  await recordCalendarEvent(viewer, "view");
  await recordCalendarEvent(viewer, "view");
  await recordCalendarEvent(ctx, "view");
  const data = await calendarAnalytics();
  expect(data).toMatchObject({ viewers: 2, withoutSubmission: 1 });
  expect(data.stages.find(s => s.stage === "submit")).toMatchObject({ users: 1, total: 2 });
  expect(data.stages.find(s => s.stage === "view")?.total).toBe(3);
  expect(data.platforms[0]).toMatchObject({ attempts: 2, successes: 1 });
  expect(await db.calendarEvent.count({ where: { platform: "private" } })).toBe(0);
  expect((await pruneCalendarEvents()).count).toBe(1);
});
