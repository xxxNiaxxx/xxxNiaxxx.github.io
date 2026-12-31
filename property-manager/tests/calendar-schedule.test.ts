import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import { syncAllFeeds, syncOrganizationFeeds, syncFeed } from "@/lib/services/calendar-feeds";
import { POST } from "@/app/api/cron/calendar-sync/route";
import { createTenant, resetDatabase } from "./helpers";

const read = vi.hoisted(() => vi.fn(async () => ({ ok: true, text: "BEGIN:VCALENDAR\nEND:VCALENDAR" })));
vi.mock("@/lib/net/safe-fetch", () => ({ fetchPublicText: read }));
const now = new Date("2027-01-10T12:00:00Z");
const later = (seconds: number) => new Date(now.getTime() + seconds * 1000);

async function fixture() {
  const ctx = await createTenant();
  const property = await db.property.create({ data: { organizationId: ctx.organizationId, name: "One", city: "Chania", country: "GR", basePrice: 40 } });
  const feed = await db.calendarFeed.create({ data: { organizationId: ctx.organizationId, propertyId: property.id, source: "AIRBNB", url: "https://example.com/demo.ics" } });
  return { ctx, feed };
}

beforeEach(async () => {
  read.mockClear();
  await resetDatabase();
});
afterEach(() => { vi.unstubAllEnvs(); });

it("refreshes on open while deduplicating rapid resumes, and polls after five minutes", async () => {
  const { ctx } = await fixture();
  expect((await syncAllFeeds(now)).feeds).toBe(1);
  expect((await syncOrganizationFeeds(ctx, { opening: true }, later(59))).feeds).toBe(0);
  expect((await syncOrganizationFeeds(ctx, { opening: true }, later(60))).feeds).toBe(1);
  expect((await syncAllFeeds(later(359))).feeds).toBe(0);
  expect((await syncAllFeeds(later(360))).feeds).toBe(1);
  await expect(syncOrganizationFeeds({ ...ctx, role: "MEMBER" }, { force: true })).rejects.toMatchObject({ code: "FORBIDDEN" });
  expect(read).toHaveBeenCalledTimes(3);
});

it("serializes concurrent triggers and recovers after an abandoned lease", async () => {
  const { ctx, feed } = await fixture();
  await Promise.all([syncAllFeeds(now), syncOrganizationFeeds(ctx, {}, now)]);
  expect(read).toHaveBeenCalledTimes(1);
  await db.calendarFeed.update({ where: { id: feed.id }, data: { syncLeaseUntil: new Date(Date.now() - 1) } });
  expect((await syncFeed(feed, later(10), undefined, true)).busy).toBe(true);
  expect((await syncAllFeeds(later(300))).feeds).toBe(1);
  expect(read).toHaveBeenCalledTimes(2);
});

it("rejects missing and wrong credentials and returns only counts for the scheduler", async () => {
  await fixture();
  const request = (value: string) => POST(new Request("https://example.com/api/cron/calendar-sync", {
    method: "POST", headers: { authorization: `Bearer ${value}` },
  }));
  vi.stubEnv("CALENDAR_SYNC_SECRET", "");
  expect((await request("")).status).toBe(401);
  vi.stubEnv("CALENDAR_SYNC_SECRET", "test-only");
  expect((await request("other")).status).toBe(401);
  expect(read).not.toHaveBeenCalled();
  expect(await (await request("test-only")).json()).toEqual({ feeds: 1, created: 0, errors: 0 });
});
