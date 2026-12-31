import { expect, it } from "vitest";
import { calendarProvider, connectionMessage } from "@/lib/calendar-connection";

it("recognizes provider hosts without trusting lookalike domains", () => {
  expect(calendarProvider("webcal://www.airbnb.gr/calendar/ical/example.ics")).toBe("AIRBNB");
  expect(calendarProvider(" https://ical.booking.com/v1/export ")).toBe("BOOKING_COM");
  expect(calendarProvider("https://fakebooking.com/calendar")).toBeNull();
  expect(calendarProvider("https://airbnb.com.example.org")).toBeNull();
  expect(calendarProvider("https://example.org/?url=booking.com")).toBeNull();
  expect(calendarProvider("invalid")).toBeNull();
});

it("distinguishes no changes, partial imports and failed syncs", () => {
  const result = { created: 0, updated: 0, cancelled: 0, skipped: 0 };
  expect(connectionMessage(result)).toContain("Δεν προέκυψαν");
  expect(connectionMessage({ ...result, created: 3 })).toContain("Νέες κρατήσεις: 3");
  expect(connectionMessage({ ...result, skipped: 1 })).toContain("Παραλείφθηκαν");
  expect(connectionMessage({ ...result, error: "Failure" })).not.toContain("διαβάστηκε");
});
