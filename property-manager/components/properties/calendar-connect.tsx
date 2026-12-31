"use client";

import { trackCalendar } from "@/lib/client/calendar-events";
import { useEffect, useRef, useState } from "react";
import { ClipboardPaste, ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/input";
import { api } from "@/lib/client/api";
import { useMutation } from "@/lib/client/use-mutation";
import { calendarProvider, connectionMessage } from "@/lib/calendar-connection";
import { CALENDAR_SOURCES, SOURCE_LABELS } from "@/lib/reservation-sources";
import type { SyncResult } from "@/lib/services/calendar-feeds";

const guides = {
  AIRBNB: {
    title: "Airbnb",
    href: "https://www.airbnb.com/hosting/calendar",
    path: "Επιλέξτε κατάλυμα → Διαθεσιμότητα → Σύνδεση ημερολογίων → Σύνδεση με άλλον ιστότοπο.",
  },
  BOOKING_COM: {
    title: "Booking.com",
    href: "https://admin.booking.com/",
    path: "Στο Extranet επιλέξτε κατάλυμα → Πρόγραμμα και τιμές → Συγχρονισμός ημερολογίων → Εξαγωγή. Αν δεν υπάρχει η επιλογή, ελέγξτε τη διαθεσιμότητά της με την Booking.com.",
  },
};

export function CalendarConnect({ propertyId }: { propertyId: string }) {
  const [source, setSource] = useState("");
  const [url, setUrl] = useState("");
  const [reading, setReading] = useState(false);
  const [notice, setNotice] = useState("");
  const { run, pending, fieldErrors, setFieldErrors } = useMutation();
  const guide = source === "AIRBNB" || source === "BOOKING_COM" ? guides[source] : null;
  const detected = calendarProvider(url);
  const mismatch = detected && source !== detected;
  const busy = reading || pending;

  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (!form.current || !window.IntersectionObserver) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) {
        trackCalendar("view");
        observer.disconnect();
      }
    });
    observer.observe(form.current);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (mismatch) trackCalendar("mismatch", source);
  }, [mismatch, source]);

  function changeSource(value: string) {
    trackCalendar("select", value);
    setSource(value);
    setUrl("");
    setFieldErrors({});
    setNotice("");
  }

  async function paste() {
    setReading(true);
    setUrl("");
    setNotice("");
    setFieldErrors({});
    try {
      const value = (await navigator.clipboard.readText()).trim();
      if (!/^(https|webcal):\/\/\S+$/i.test(value)) {
        trackCalendar("paste_failed", source);
        setNotice("Αντιγράψτε ολόκληρο τον σύνδεσμο εξαγωγής ημερολογίου και δοκιμάστε ξανά.");
        return;
      }
      setUrl(value);
    } catch {
      trackCalendar("paste_failed", source);
      setNotice("Κάντε επικόλληση στο πεδίο συνδέσμου. Σε κινητό, πατήστε παρατεταμένα το πεδίο.");
    } finally {
      setReading(false);
    }
  }

  return (
    <form ref={form} className="grid min-w-0 gap-3 rounded-xl border border-border p-4" onSubmit={(event) => {
      event.preventDefault();
      if (!source || !url.trim() || mismatch || busy) return;
      setNotice("");
      void run(() => api<{ result: SyncResult }>(`/api/properties/${propertyId}/calendars`, {
        body: { source, url: url.trim() },
      }), {
        onSuccess: ({ result }) => {
          setNotice(connectionMessage(result));
          setUrl("");
          setSource("");
        },
      });
    }}>
      <fieldset disabled={busy} className="grid min-w-0 gap-3">
        <legend className="mb-2 font-semibold">1. Πού δέχεστε κρατήσεις;</legend>
        <div className="grid gap-2 sm:grid-cols-3">
          {(["AIRBNB", "BOOKING_COM", "OTHER"] as const).map((key) => {
            const selected = key === source || (key === "OTHER" && !!source && !guide);
            return <Button key={key} type="button" aria-pressed={selected} variant={selected ? "default" : "outline"}
              onClick={() => { if (!selected) changeSource(key); }}>
              {key === "OTHER" ? "Άλλη πλατφόρμα" : guides[key].title}
            </Button>;
          })}
        </div>
        {source && <>
          {guide ? (
            <div className="grid gap-2 rounded-lg bg-muted p-3">
              <strong>2. Αντιγράψτε τον σύνδεσμο ημερολογίου</strong>
              <p>{guide.path}</p>
              <Button asChild variant="outline" className="justify-self-start">
                <a onClick={() => trackCalendar("open", source)} href={guide.href} target="_blank" rel="noopener noreferrer">Άνοιγμα {guide.title} <ExternalLink /></a>
              </Button>
              <p className="text-xs">Αντιγράψτε τον σύνδεσμο εξαγωγής iCal και επιστρέψτε εδώ. Δεν ζητάμε τον κωδικό σας.</p>
            </div>
          ) : (
            <Field label="2. Επιλέξτε πλατφόρμα και αντιγράψτε τον σύνδεσμο εξαγωγής της" htmlFor="feed-source">
              <Select id="feed-source" value={source} onChange={(e) => changeSource(e.target.value)}>
                {CALENDAR_SOURCES.slice(2).map((s) => <option key={s} value={s}>{s === "OTHER" ? "Άλλη πλατφόρμα" : SOURCE_LABELS[s]}</option>)}
              </Select>
            </Field>
          )}
          <Field label="3. Σύνδεσμος εξαγωγής iCal" htmlFor="feed-url" error={fieldErrors.url}>
            <Input id="feed-url" type="password" autoComplete="off" spellCheck={false} value={url}
              onChange={(e) => { setUrl(e.target.value); setFieldErrors({}); setNotice(""); }}
              placeholder="Επικολλήστε τον ιδιωτικό σύνδεσμο" />
          </Field>
          {mismatch && detected && <p role="alert">
            Ο σύνδεσμος φαίνεται να προέρχεται από {guides[detected].title}.{" "}
            <button type="button" className="underline" onClick={() => setSource(detected)}>Αλλαγή σε {guides[detected].title}</button>
          </p>}
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" loading={reading} onClick={paste}><ClipboardPaste /> Επικόλληση</Button>
            <Button type="submit" disabled={!url.trim() || !!mismatch || busy} loading={pending}>Σύνδεση ημερολογίου</Button>
          </div>
        </>}
      </fieldset>
      <div role="status" className="empty:hidden rounded-lg bg-muted p-3">{pending ? "Ελέγχουμε το ημερολόγιο…" : notice}</div>
    </form>
  );
}
