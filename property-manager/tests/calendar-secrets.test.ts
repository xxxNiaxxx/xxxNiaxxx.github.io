import { expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import { isEncrypted } from "@/lib/crypto/fields";
import { addFeed, exportIcs, getPropertyCalendars, rotateExportToken, syncFeed } from "@/lib/services/calendar-feeds";
import { protectCalendarSecrets } from "@/lib/services/calendar-secrets";
import { exportOrganizationData } from "@/lib/services/data-export";
import { createTenant, resetDatabase } from "./helpers";

vi.mock("@/lib/net/safe-fetch", () => ({
  fetchPublicText: async () => ({ ok: true, text: "BEGIN:VCALENDAR\nVERSION:2.0\nEND:VCALENDAR" }),
}));

it("protects new and legacy feeds, keeps existing export links usable until rotation", async () => {
  await resetDatabase();
  const ctx = await createTenant();
  const token = "a".repeat(24);
  const { id } = await db.property.create({ data: {
    organizationId: ctx.organizationId, name: "Studio", city: "Chania", country: "GR", basePrice: 70, icalToken: token,
  } });
  const url = "https://example.com/private.ics?secret=sample";
  await db.calendarFeed.create({ data: { propertyId: id, organizationId: ctx.organizationId, source: "AIRBNB", url } });
  expect(await exportIcs(token)).toContain("BEGIN:VCALENDAR");
  expect(await protectCalendarSecrets()).toEqual({ updated: 2, unreadable: 0 });
  expect((await protectCalendarSecrets()).updated).toBe(0);
  const feed = await db.calendarFeed.findFirstOrThrow({ where: { propertyId: id } });
  expect(isEncrypted(feed.url)).toBe(true);
  expect(isEncrypted((await db.property.findUniqueOrThrow({ where: { id } })).icalToken)).toBe(true);
  const read = vi.fn(async () => "BEGIN:VCALENDAR\nEND:VCALENDAR");
  await syncFeed(feed, new Date(), read);
  expect(read).toHaveBeenCalledWith(url);
  await expect(addFeed(ctx, id, { source: "AIRBNB", url })).rejects.toMatchObject({ code: "CONFLICT" });
  const added = await addFeed(ctx, id, { source: "BOOKING_COM", url: url + "2" });
  expect(added.result.error).toBeUndefined();
  expect(added.feed.url).not.toContain("private");
  expect(isEncrypted((await db.calendarFeed.findUniqueOrThrow({ where: { id: added.feed.id } })).url)).toBe(true);
  const member = await getPropertyCalendars({ ...ctx, role: "MEMBER" }, id);
  expect(member.exportPath).toBeNull();
  expect(JSON.stringify(member)).not.toContain("private");
  expect((await getPropertyCalendars(ctx, id)).exportPath).toBe(`/api/ical/${token}`);
  const data = await exportOrganizationData(ctx);
  expect(data.calendarFeeds[0]).not.toHaveProperty("url");
  expect(data.calendarFeeds[0]).not.toHaveProperty("urlIndex");
  expect(data.properties[0]).not.toHaveProperty("icalTokenHash");
  expect(data.properties[0]).not.toHaveProperty("icalToken");
  expect(await exportIcs(token)).toContain("BEGIN:VCALENDAR");
  const rotated = await rotateExportToken(ctx, id);
  expect(await exportIcs(token)).toBeNull();
  expect(await exportIcs(rotated.exportPath.split("/").at(-1)!)).toContain("BEGIN:VCALENDAR");
});
