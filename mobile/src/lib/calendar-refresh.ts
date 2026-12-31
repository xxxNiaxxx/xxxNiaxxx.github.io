import { useEffect } from "react";
import { AppState } from "react-native";
import { api } from "./api";

const listeners = new Set<() => void>();

export function onCalendarRefresh(refresh: () => void) {
  listeners.add(refresh);
  return () => { listeners.delete(refresh); };
}

export function useCalendarRefresh(organizationId?: string) {
  useEffect(() => {
    if (!organizationId) return;
    let disposed = false;
    let running = false;
    let active = AppState.currentState == null || AppState.currentState === "active";
    async function sync(opening: boolean) {
      if (!active || running) return;
      running = true;
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 65_000);
      try {
        await api("/api/calendars/sync", { body: { opening }, signal: controller.signal });
        if (!disposed && active) listeners.forEach(refresh => refresh());
      } catch {
        // Leave current screen data in place until the next attempt.
      } finally {
        clearTimeout(timeout);
        running = false;
      }
    }
    const subscription = AppState.addEventListener("change", state => {
      active = state === "active";
      if (active) void sync(true);
    });
    const timer = setInterval(() => void sync(false), 300_000);
    void sync(true);
    return () => {
      disposed = true;
      clearInterval(timer);
      subscription.remove();
    };
  }, [organizationId]);
}
