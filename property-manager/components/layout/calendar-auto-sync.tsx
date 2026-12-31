"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

export function CalendarAutoSync() {
  const router = useRouter();
  useEffect(() => {
    let disposed = false;
    let running = false;
    async function sync(opening: boolean) {
      if (running || document.visibilityState !== "visible" || !navigator.onLine) return;
      running = true;
      try {
        const response = await fetch("/api/calendars/sync", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ opening }), signal: AbortSignal.timeout(65_000),
        });
        // Another client or the scheduled job may have updated the DB already.
        if (response.ok && !disposed && document.visibilityState === "visible") router.refresh();
      } catch {
        // Retry on reconnect, next foreground event or timer.
      } finally {
        running = false;
      }
    }
    const resume = () => void sync(true);
    const restore = (event: PageTransitionEvent) => { if (event.persisted) resume(); };
    const timer = window.setInterval(() => void sync(false), 300_000);
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("online", resume);
    window.addEventListener("pageshow", restore);
    resume();
    return () => {
      disposed = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("online", resume);
      window.removeEventListener("pageshow", restore);
    };
  }, [router]);
  return null;
}
