import { z } from "zod";
import { db } from "@/lib/db";
import type { OrgContext } from "@/lib/permissions";
import { CALENDAR_SOURCES } from "@/lib/reservation-sources";

export const browserEvent = z.object({
  stage: z.enum(["view", "select", "open", "paste_failed", "mismatch", "later"]),
  platform: z.enum(CALENDAR_SOURCES).optional(),
}).strict();

type Stage = z.infer<typeof browserEvent>["stage"] | "submit" | "invalid" | "duplicate" | "failed" | "connected" | "partial" | "unexpected";
const windowMs = 30 * 86400000;

export async function recordCalendarEvent(ctx: OrgContext, stage: Stage, source?: unknown) {
  const platform = source === "AIRBNB" || source === "BOOKING_COM" ? source : source ? "OTHER" : "UNKNOWN";
  try {
    await db.calendarEvent.create({ data: { userId: ctx.userId, organizationId: ctx.organizationId, stage, platform } });
  } catch {
    // Metrics must never interrupt a reservation import.
    console.warn("Calendar metrics unavailable");
  }
}

export function pruneCalendarEvents() {
  return db.calendarEvent.deleteMany({ where: { createdAt: { lt: new Date(Date.now() - windowMs) } } });
}

export async function calendarAnalytics() {
  const [rows, properties, healthy] = await Promise.all([
    db.calendarEvent.groupBy({
      by: ["userId", "stage", "platform"],
      where: { createdAt: { gte: new Date(Date.now() - windowMs) }, organization: { isDemo: false } },
      _count: { _all: true },
    }),
    db.organization.count({ where: { isDemo: false, properties: { some: {} } } }),
    db.organization.count({ where: { isDemo: false, calendarFeeds: { some: { lastSyncedAt: { not: null }, lastError: null } } } }),
  ]);
  function metric(stage: Stage, platform?: string) {
    const matches = rows.filter(r => r.stage === stage && (!platform || r.platform === platform));
    return { users: new Set(matches.map(r => r.userId)).size, total: matches.reduce((n, r) => n + r._count._all, 0) };
  }
  const labels: Record<Stage, string> = {
    view: "Είδαν τον οδηγό", select: "Επέλεξαν πλατφόρμα", open: "Άνοιξαν την πλατφόρμα",
    later: "Επέλεξαν «Αργότερα»", paste_failed: "Αποτυχία επικόλλησης", mismatch: "Ασυμφωνία πλατφόρμας",
    submit: "Υπέβαλαν σύνδεσμο", invalid: "Μη έγκυρα στοιχεία", duplicate: "Ήδη καταχωρισμένο",
    failed: "Αποτυχία πρώτης ανάγνωσης", unexpected: "Άλλο σφάλμα προσθήκης",
    partial: "Ανάγνωση με παραλείψεις", connected: "Επιτυχής ανάγνωση χωρίς παραλείψεις",
  };
  const viewers = new Set(rows.filter(r => r.stage === "view").map(r => r.userId));
  const submitters = new Set(rows.filter(r => r.stage === "submit").map(r => r.userId));
  const withoutSubmission = [...viewers].filter(id => !submitters.has(id)).length;
  return {
    properties, healthy, withoutSubmission, viewers: viewers.size,
    stages: (Object.keys(labels) as Stage[]).map(stage => ({ stage, label: labels[stage], ...metric(stage) })),
    platforms: ["AIRBNB", "BOOKING_COM", "OTHER", "UNKNOWN"].map(platform => ({
      platform, attempts: metric("submit", platform).total, successes: metric("connected", platform).total,
    })),
  };
}
