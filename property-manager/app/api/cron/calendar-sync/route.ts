import { syncAllFeeds } from "@/lib/services/calendar-feeds";

export const maxDuration = 60;

/** Narrow, separately authenticated trigger. Never run billing or notifications here. */
export async function POST(req: Request) {
  const secret = process.env.CALENDAR_SYNC_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return new Response("Unauthorized", { status: 401 });
  }
  return Response.json(await syncAllFeeds(), { headers: { "Cache-Control": "no-store" } });
}
