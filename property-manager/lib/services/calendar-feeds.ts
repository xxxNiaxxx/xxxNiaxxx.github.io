import { decryptField, UNREADABLE } from "@/lib/crypto/fields";
import { protectedExport, protectedFeed, tokenHash } from "./calendar-secrets";
import { randomBytes } from "node:crypto";
import type { CalendarFeed } from "@prisma/client";
import { z } from "zod";
import { CALENDAR_SOURCES } from "@/lib/reservation-sources";
import { db } from "@/lib/db";
import { addDaysISO, dateToISO, isoToDate, todayISO } from "@/lib/dates";
import { AppError, conflict, notFound } from "@/lib/errors";
import { buildIcs, classifyEvent, parseIcs, type IcsEvent } from "@/lib/ical/ics";
import { BlockedUrlError, fetchPublicText } from "@/lib/net/safe-fetch";
import { label } from "@/lib/labels";
import { hasRole, type OrgContext } from "@/lib/permissions";
import { isMirror, recordConflict, resolveGoneConflicts } from "./calendar-conflicts";
import { cancelReservation, createReservation, updateReservation } from "./reservations";
import { assertProperty } from "./scope";

/** Feeds are re-read at most this often when the app asks for a sync. */
export const SYNC_INTERVAL_MINUTES = 5;
const CANCELLATION_CONFIRMATION_MINUTES = 30;
const MAX_ICS_BYTES = 5_000_000;

const feedInput = z.object({
  source: z.enum(CALENDAR_SOURCES),
  url: z
    .string()
    .trim()
    .url("Επικολλήστε ολόκληρο τον σύνδεσμο iCal (https://…)")
    .refine((u) => {
      try {
        const { protocol, hostname } = new URL(u.replace(/^webcal:/i, "https:"));
        // Only public https hosts — never the server's own network.
        return protocol === "https:" && hostname.includes(".") && !/^(localhost|[\d.]+|\[.*\])$/i.test(hostname) && !/\.(local|internal)$/i.test(hostname);
      } catch {
        return false;
      }
    }, "Ο σύνδεσμος πρέπει να είναι https:// από το Airbnb, το Booking.com ή άλλη πλατφόρμα"),
});

function assertAdmin(ctx: OrgContext) {
  if (!hasRole(ctx, "ADMIN")) throw new AppError("FORBIDDEN", "Μόνο ο ιδιοκτήτης και οι διαχειριστές αλλάζουν τα ημερολόγια");
}

const historySchema = z.array(z.object({
  at: z.string().datetime(), success: z.boolean(),
  created: z.number(), updated: z.number(), cancelled: z.number(), skipped: z.number(),
})).catch([]);

function serializeFeed(f: CalendarFeed) {
  return {
    id: f.id,
    propertyId: f.propertyId,
    source: f.source,
    // Older mobile clients expect a string. Never send the private URL.
    url: "Ιδιωτικός σύνδεσμος",
    lastSyncedAt: f.lastSyncedAt?.toISOString() ?? null,
    lastError: f.lastError,
    history: historySchema.parse(f.syncHistory),
  };
}
export type CalendarFeedDTO = ReturnType<typeof serializeFeed>;

export async function getPropertyCalendars(ctx: OrgContext, propertyId: string) {
  const property = await assertProperty(ctx, propertyId);
  const feeds = await db.calendarFeed.findMany({ where: { organizationId: ctx.organizationId, propertyId }, orderBy: { createdAt: "asc" } });
  const token = hasRole(ctx, "ADMIN") ? decryptField(property.icalToken) : null;
  return { feeds: feeds.map(serializeFeed), exportPath: token && token !== UNREADABLE ? `/api/ical/${token}` : null };
}

export async function addFeed(ctx: OrgContext, propertyId: string, input: unknown) {
  assertAdmin(ctx);
  await assertProperty(ctx, propertyId);
  const data = feedInput.parse(input);
  const url = data.url.replace(/^webcal:/i, "https:");
  const existing = await db.calendarFeed.findMany({ where: { propertyId, organizationId: ctx.organizationId }, select: { url: true } });
  const exists = existing.some(row => decryptField(row.url) === url);
  if (exists) throw conflict("Αυτό το ημερολόγιο έχει ήδη προστεθεί");
  const feed = await db.calendarFeed.create({ data: { organizationId: ctx.organizationId, propertyId, source: data.source, ...protectedFeed(propertyId, url) } });
  const result = await syncFeed(feed);
  return { feed: serializeFeed(await db.calendarFeed.findUniqueOrThrow({ where: { id: feed.id } })), result };
}

export async function deleteFeed(ctx: OrgContext, id: string) {
  assertAdmin(ctx);
  const feed = await db.calendarFeed.findFirst({ where: { id, organizationId: ctx.organizationId } });
  if (!feed) throw notFound("Calendar");
  // Reservations it created stay (they may have amounts by now); they just stop following the feed.
  await db.calendarFeed.delete({ where: { id } });
}

/** Creates (or replaces) the secret link of the property's own iCal export. */
export async function rotateExportToken(ctx: OrgContext, propertyId: string) {
  assertAdmin(ctx);
  await assertProperty(ctx, propertyId);
  const token = randomBytes(18).toString("base64url");
  await db.property.update({ where: { id: propertyId }, data: protectedExport(token) });
  return { exportPath: `/api/ical/${token}` };
}

/** Public iCal of a property's stays (no guest data), for Airbnb/Booking to block those dates. */
export async function exportIcs(token: string, now = new Date()) {
  if (!/^[A-Za-z0-9_-]{24}$/.test(token)) return null;
  const property = await db.property.findFirst({
    where: { OR: [{ icalTokenHash: tokenHash(token) }, { icalTokenHash: null, icalToken: token }] },
    select: { id: true, name: true },
  });
  if (!property) return null;
  const from = addDaysISO(todayISO(now), -30);
  const stays = await db.reservation.findMany({
    where: { propertyId: property.id, status: { in: ["CONFIRMED", "PENDING", "COMPLETED"] }, checkOut: { gte: isoToDate(from) } },
    select: { id: true, checkIn: true, checkOut: true },
    orderBy: { checkIn: "asc" },
  });
  return buildIcs(
    property.name,
    stays.map((s) => ({ uid: `${s.id}@brachychronia.ai`, start: dateToISO(s.checkIn), end: dateToISO(s.checkOut), summary: "Μη διαθέσιμο" })),
    now,
  );
}

/** Errors whose message is meant for the user (others become a generic message). */
class FeedError extends Error {}

async function fetchIcs(url: string) {
  try {
    const res = await fetchPublicText(url, { maxBytes: MAX_ICS_BYTES, timeoutMs: 15_000, headers: { "User-Agent": "Brachychronia.ai calendar sync", Accept: "text/calendar, */*" } });
    if (!res.ok) throw new FeedError(`Το ημερολόγιο απάντησε με σφάλμα ${res.status}. Ελέγξτε τον σύνδεσμο.`);
    return res.text;
  } catch (e) {
    if (e instanceof BlockedUrlError) throw new FeedError(e.message === "too-large" ? "Το ημερολόγιο είναι πολύ μεγάλο" : "Ο σύνδεσμος δεν είναι δημόσιο ημερολόγιο iCal");
    throw e;
  }
}

async function placeholderGuest(organizationId: string, source: string) {
  const lastName = label(source);
  const existing = await db.guest.findFirst({ where: { organizationId, firstName: "Επισκέπτης", lastName } });
  return existing?.id ?? (await db.guest.create({ data: { organizationId, firstName: "Επισκέπτης", lastName, notes: "Κρατήσεις από το ημερολόγιο (iCal) χωρίς όνομα επισκέπτη." } })).id;
}

export interface SyncResult { created: number; updated: number; cancelled: number; skipped: number; busy?: boolean; error?: string }

/**
 * Reads a feed and brings its stays into the app: new stays are created
 * (amount and guest to be filled in), changed dates are updated, stays that
 * missing twice before arrival can be cancelled. Dates already taken by another
 * reservation are left alone (e.g. the same booking entered by hand).
 */
export async function syncFeed(feed: CalendarFeed, now = new Date(), fetchText: (url: string) => Promise<string> = fetchIcs, checkSnapshot = false): Promise<SyncResult> {
  const lease = new Date(Date.now() + 90_000);
  const claimed = await db.calendarFeed.updateMany({
    where: { id: feed.id, ...(checkSnapshot ? { lastSyncedAt: feed.lastSyncedAt } : {}),
      OR: [{ syncLeaseUntil: null }, { syncLeaseUntil: { lte: new Date() } }] },
    data: { syncLeaseUntil: lease },
  });
  if (!claimed.count) return { created: 0, updated: 0, cancelled: 0, skipped: 0, busy: true };
  try {
    const current = await db.calendarFeed.findUniqueOrThrow({ where: { id: feed.id } });
    const result = await readFeed(current, now, fetchText);
    const { created, updated, cancelled, skipped } = result;
    const run = { at: now.toISOString(), success: !result.error, created, updated, cancelled, skipped };
    await db.calendarFeed.updateMany({
      where: { id: feed.id, syncLeaseUntil: lease },
      data: {
        lastSyncedAt: now, lastError: result.error ?? null,
        syncHistory: [run, ...historySchema.parse(current.syncHistory)].slice(0, 10),
      },
    });
    return result;
  } finally {
    await db.calendarFeed.updateMany({ where: { id: feed.id, syncLeaseUntil: lease }, data: { syncLeaseUntil: null } });
  }
}

async function readFeed(feed: CalendarFeed, now = new Date(), fetchText: (url: string) => Promise<string> = fetchIcs): Promise<SyncResult> {
  const ctx: OrgContext = { userId: "calendar-sync", organizationId: feed.organizationId, role: "OWNER" };
  const today = todayISO(now);
  const result: SyncResult = { created: 0, updated: 0, cancelled: 0, skipped: 0 };
  try {
    const url = decryptField(feed.url);
    if (url === UNREADABLE) throw new FeedError("Ο σύνδεσμος δεν μπορεί να διαβαστεί. Επικοινωνήστε με την υποστήριξη.");
    const text = (await fetchText(url)).trim();
    if (!text.includes("BEGIN:VCALENDAR")) throw new FeedError("Ο σύνδεσμος δεν είναι ημερολόγιο iCal (.ics)");
    const parsed = parseIcs(text);
    const lines = text.split(/\r?\n/);
    const count = (line: string) => lines.filter(l => l === line).length;
    if (lines[0] !== "BEGIN:VCALENDAR" || lines.at(-1) !== "END:VCALENDAR" ||
        count("BEGIN:VCALENDAR") !== 1 || count("END:VCALENDAR") !== 1 ||
        count("BEGIN:VEVENT") !== parsed.length || count("END:VEVENT") !== parsed.length) {
      throw new FeedError("Ελλιπές ημερολόγιο iCal. Οι κρατήσεις δεν άλλαξαν.");
    }
    const events = parsed
      .map((e) => ({ e, ...classifyEvent(feed.source, e) }))
      // Past stays come from the platform's export file, not the calendar.
      .filter(({ stay, e }) => stay && e.end >= addDaysISO(today, -3));
    const seen = new Set(parsed.map(e => e.uid));
    let incomplete = false;
    const eventKeys: { uid: string; start: string; end: string }[] = [];

    for (const { e, code, phoneLast4 } of events) {

      eventKeys.push({ uid: e.uid, start: e.start, end: e.end });
      try {
        await syncEvent(ctx, feed, e, code, phoneLast4, result, today);
      } catch {
        incomplete = true;
        result.skipped++;
      }
    }

    if (incomplete) throw new FeedError("Ορισμένα συμβάντα δεν διαβάστηκαν. Δεν έγιναν αυτόματες ακυρώσεις.");
    const scope = { calendarFeedId: feed.id, propertyId: feed.propertyId, organizationId: feed.organizationId };
    const future = await db.reservation.findMany({
      where: { ...scope, status: { in: ["CONFIRMED", "PENDING"] }, checkIn: { gt: isoToDate(today) }, icalUid: { not: null } },
      select: { id: true, icalUid: true, icalMissingSince: true },
    });
    // Even an event no longer classified as a stay still proves its UID exists.
    const gone = future.filter(r => r.icalUid && !seen.has(r.icalUid));
    if (gone.length >= 2 && gone.length * 2 >= future.length) {
      throw new FeedError(`Λείπουν ${gone.length} κρατήσεις. Δεν ακυρώθηκαν. Ελέγξτε τις στην πλατφόρμα πριν κάνετε αλλαγές.`);
    }
    const returned = future.filter(r => r.icalMissingSince && r.icalUid && seen.has(r.icalUid));
    if (returned.length) await db.reservation.updateMany({
      where: { ...scope, id: { in: returned.map(r => r.id) } }, data: { icalMissingSince: null },
    });
    for (const r of gone) {
      if (!r.icalMissingSince) {
        await db.reservation.updateMany({
          where: { ...scope, id: r.id, icalUid: r.icalUid, icalMissingSince: null }, data: { icalMissingSince: now },
        });
        continue;
      }
      if (now.getTime() - r.icalMissingSince.getTime() < CANCELLATION_CONFIRMATION_MINUTES * 60_000) continue;
      const claimed = await db.reservation.updateMany({
        where: { ...scope, id: r.id, icalUid: r.icalUid, icalMissingSince: r.icalMissingSince,
          status: { in: ["CONFIRMED", "PENDING"] }, checkIn: { gt: isoToDate(today) } },
        data: { icalMissingSince: null },
      });
      if (!claimed.count) continue;
      await cancelReservation(ctx, r.id);
      result.cancelled++;
    }
    await resolveGoneConflicts(feed.id, eventKeys);
  } catch (e) {
    // A failed or suspicious snapshot breaks the confirmation sequence.
    await db.reservation.updateMany({
      where: { calendarFeedId: feed.id, icalMissingSince: { not: null } }, data: { icalMissingSince: null },
    });
    result.error = e instanceof FeedError ? e.message : "Δεν ήταν δυνατή η σύνδεση με το ημερολόγιο. Ελέγξτε τον σύνδεσμο ή δοκιμάστε αργότερα.";
  }
  return result;
}

async function syncEvent(ctx: OrgContext, feed: CalendarFeed, e: IcsEvent, code: string | null, phoneLast4: string | null, result: SyncResult, today: string) {
  let existing = await db.reservation.findFirst({ where: { calendarFeedId: feed.id, icalUid: e.uid } });
  if (!existing && code) {
    // Already imported from the platform's export file: just link it to the calendar.
    existing = await db.reservation.findFirst({ where: { organizationId: feed.organizationId, propertyId: feed.propertyId, source: feed.source, externalId: code } });
    if (existing) await db.reservation.update({ where: { id: existing.id }, data: { calendarFeedId: feed.id, icalUid: e.uid, icalMissingSince: null } });
  }
  if (existing) {
    if (existing.status === "CANCELLED") return; // cancelled or dismissed in the app: never revived
    if (dateToISO(existing.checkIn) !== e.start || dateToISO(existing.checkOut) !== e.end) {
      await updateReservation(ctx, existing.id, { checkIn: e.start, checkOut: e.end });
      result.updated++;
    }
    return;
  }
  const taken = await db.reservation.findMany({
    where: { propertyId: feed.propertyId, status: { in: ["CONFIRMED", "PENDING"] }, checkIn: { lt: isoToDate(e.end) }, checkOut: { gt: isoToDate(e.start) } },
    select: { id: true, checkIn: true, checkOut: true },
  });
  if (taken.length) {
    // Dates already taken: the same stay entered by hand, our own dates mirrored back, or a double booking.
    if (!isMirror(e, taken)) await recordConflict(feed, e, code, taken);
    result.skipped++;
    return;
  }
  const created = await createReservation(ctx, {
    propertyId: feed.propertyId,
    guestId: await placeholderGuest(feed.organizationId, feed.source),
    checkIn: e.start,
    checkOut: e.end,
    guestsCount: 1,
    totalAmount: 0,
    source: feed.source,
    status: e.end <= today ? "COMPLETED" : "CONFIRMED",
    confirmationCode: code ?? undefined,
    externalId: code ?? undefined,
    notes: [`Από το ημερολόγιο ${label(feed.source)} — συμπληρώστε ποσό και επισκέπτη (ή κάντε εισαγωγή του αρχείου κρατήσεων).`, phoneLast4 ? `Τηλέφωνο: …${phoneLast4}` : null].filter(Boolean).join("\n"),
  });
  await db.reservation.update({ where: { id: created.id }, data: { calendarFeedId: feed.id, icalUid: e.uid, icalMissingSince: null } });
  // The dates were freed (the other stay was cancelled): no longer a double booking.
  await db.calendarConflict.updateMany({ where: { feedId: feed.id, icalUid: e.uid, resolvedAt: null }, data: { resolvedAt: new Date() } });
  result.created++;
}

/** Bound work per serverless invocation. Oldest feeds get the first slots on the next run. */
async function runFeeds(feeds: CalendarFeed[], now: Date, budgetMs: number) {
  const deadline = Date.now() + budgetMs;
  const totals = { feeds: 0, created: 0, updated: 0, cancelled: 0, skipped: 0, errors: [] as string[] };
  const groups = new Map<string, CalendarFeed[]>();
  for (const feed of feeds) {
    const group = groups.get(feed.propertyId) ?? [];
    group.push(feed);
    groups.set(feed.propertyId, group);
  }
  // Serialize calendars for the same property so overlap checks see earlier imports.
  const queue = [...groups.values()];
  async function worker() {
    while (queue.length && Date.now() < deadline) {
      for (const feed of queue.shift()!) {
        if (Date.now() >= deadline) return;
        try {
          const result = await syncFeed(feed, now, fetchIcs, true);
          if (result.busy) continue;
          totals.feeds++;
          totals.created += result.created;
          totals.updated += result.updated;
          totals.cancelled += result.cancelled;
          totals.skipped += result.skipped;
          if (result.error) totals.errors.push(result.error);
        } catch {
          totals.errors.push("Ο συγχρονισμός δεν ολοκληρώθηκε. Δοκιμάστε ξανά.");
        }
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(3, queue.length) }, worker));
  return totals;
}

const oldest = { lastSyncedAt: { sort: "asc", nulls: "first" } } as const;

export async function syncOrganizationFeeds(ctx: OrgContext, opts: { propertyId?: string; force?: boolean; opening?: boolean } = {}, now = new Date()) {
  if (opts.propertyId) await assertProperty(ctx, opts.propertyId);
  if (opts.force && !hasRole(ctx, "ADMIN")) throw new AppError("FORBIDDEN", "Μόνο ο ιδιοκτήτης και οι διαχειριστές συγχρονίζουν χειροκίνητα");
  const staleBefore = new Date(now.getTime() - (opts.opening ? 1 : SYNC_INTERVAL_MINUTES) * 60_000);
  const feeds = await db.calendarFeed.findMany({
    where: {
      organizationId: ctx.organizationId,
      ...(opts.propertyId ? { propertyId: opts.propertyId } : {}),
      ...(opts.force ? {} : { OR: [{ lastSyncedAt: null }, { lastSyncedAt: { lte: staleBefore } }] }),
    },
    orderBy: oldest,
  });
  return runFeeds(feeds, now, 35_000);
}

export async function syncAllFeeds(now = new Date(), budgetMs = 35_000) {
  const feeds = await db.calendarFeed.findMany({
    where: { OR: [{ lastSyncedAt: null }, { lastSyncedAt: { lte: new Date(now.getTime() - SYNC_INTERVAL_MINUTES * 60_000) } }] },
    orderBy: oldest, take: 100,
  });
  const result = await runFeeds(feeds, now, budgetMs);
  return { feeds: result.feeds, created: result.created, errors: result.errors.length };
}
