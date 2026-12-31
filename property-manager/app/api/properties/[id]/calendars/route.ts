import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { AppError } from "@/lib/errors";
import { recordCalendarEvent } from "@/lib/services/calendar-analytics";
import { created, readJson, route } from "@/lib/api";
import { requireOrganizationMember, requireRole } from "@/lib/auth";
import { addFeed, getPropertyCalendars } from "@/lib/services/calendar-feeds";

type P = { id: string };

/** iCal feeds imported for the property and its own export link. */
export const GET = route<P>(async (_req, { id }) => {
  const data = await getPropertyCalendars(await requireOrganizationMember(), id);
  return NextResponse.json({ data }, { headers: { "Cache-Control": "private, no-store" } });
});

/** { source: "AIRBNB" | "BOOKING_COM" | "OTHER", url } — added and synced right away. */
export const POST = route<P>(async (req, { id }) => {
  const ctx = await requireRole("ADMIN");
  const input = await readJson(req);
  const source = input && typeof input === "object" && "source" in input ? input.source : undefined;
  await recordCalendarEvent(ctx, "submit", source);
  try {
    const data = await addFeed(ctx, id, input);
    await recordCalendarEvent(ctx, data.result.error ? "failed" : data.result.skipped ? "partial" : "connected", source);
    return created(data);
  } catch (error) {
    await recordCalendarEvent(ctx, error instanceof ZodError ? "invalid" :
      error instanceof AppError && error.code === "CONFLICT" ? "duplicate" : "unexpected", source);
    throw error;
  }
});
