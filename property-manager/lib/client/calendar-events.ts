import type { browserEvent } from "@/lib/services/calendar-analytics";
import type { z } from "zod";

export function trackCalendar(stage: z.infer<typeof browserEvent>["stage"], platform?: string) {
  void fetch("/api/calendars/events", {
    method: "POST", keepalive: true, headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ stage, platform }),
  }).catch(() => {});
}
