import { readJson, route } from "@/lib/api";
import { requireRole } from "@/lib/auth";
import { rateLimited } from "@/lib/request";
import { browserEvent, recordCalendarEvent } from "@/lib/services/calendar-analytics";

export const POST = route(async req => {
  const ctx = await requireRole("ADMIN");
  const { stage, platform } = browserEvent.parse(await readJson(req));
  if (!await rateLimited(`calendar-events:${ctx.userId}`, 60, 60000)) {
    await recordCalendarEvent(ctx, stage, platform);
  }
});
