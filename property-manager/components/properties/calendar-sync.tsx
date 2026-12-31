"use client";

import { Check, Copy, RefreshCw, Trash2 } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { CalendarConnect } from "./calendar-connect";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/client/api";
import { useMutation } from "@/lib/client/use-mutation";
import { formatDateTime } from "@/lib/format";
import { CALENDAR_SOURCES, SOURCE_LABELS } from "@/lib/reservation-sources";
import type { CalendarFeedDTO } from "@/lib/services/calendar-feeds";

const SOURCE: Record<string, string> = Object.fromEntries(CALENDAR_SOURCES.map((s) => [s, s === "OTHER" ? "Άλλη πλατφόρμα" : SOURCE_LABELS[s]]));

/** iCal import (Airbnb/Booking → app) and export (app → Airbnb/Booking) for one property. */
export function CalendarSync({ propertyId, feeds, exportPath, canEdit }: { propertyId: string; feeds: CalendarFeedDTO[]; exportPath: string | null; canEdit: boolean }) {
  const { run, pending } = useMutation();
  const sync = useMutation();
  const [copied, setCopied] = useState(false);
  const exportUrl = exportPath && typeof window !== "undefined" ? `${window.location.origin}${exportPath}` : null;

  const summary = (r: { created: number; updated: number; cancelled: number; errors?: string[]; error?: string }) =>
    `${r.created} νέες, ${r.updated} αλλαγές, ${r.cancelled} ακυρώσεις${r.errors?.length || r.error ? " — με σφάλμα" : ""}`;

  return (
    <div className="grid gap-5 text-sm">
      <div className="grid gap-2">
        <div className="font-medium">Λήψη κρατήσεων από τις πλατφόρμες</div>
        <p className="text-[13px] text-muted-foreground">
          Οι νέες κρατήσεις ενημερώνονται αυτόματα στο άνοιγμα και περιοδικά όσο χρησιμοποιείτε την εφαρμογή. Το iCal δεν έχει ποσά ούτε ονόματα:
          συμπληρώστε τα ή κάντε <Link href="/reservations/import" className="underline">εισαγωγή του αρχείου κρατήσεων</Link> — θα ενημερωθούν οι ίδιες κρατήσεις.
        </p>
        <Link href="/help#airbnb-booking" className="text-[13px] font-medium text-accent underline-offset-4 hover:underline">Πώς παίρνω τον σύνδεσμο από το Airbnb και τη Booking →</Link>
        {feeds.length > 0 && (
          <ul className="divide-y divide-border rounded-xl border border-border">
            {feeds.map((f) => (
              <li key={f.id} className="flex items-start justify-between gap-3 px-3 py-2.5">
                <div className="min-w-0">
                  <div className="font-medium">{SOURCE[f.source] ?? f.source}</div>
                  <div className={`text-xs ${f.lastError ? "text-danger" : "text-muted-foreground"}`}>
                    {f.lastError ?? (f.lastSyncedAt ? `Τελευταίος συγχρονισμός ${formatDateTime(f.lastSyncedAt)}` : "Δεν έχει συγχρονιστεί")}
                  </div>
                  {f.history.length >= 3 && f.history.slice(0, 3).every(run => !run.success) && (
                    <p className="mt-1 text-xs text-danger">Οι τελευταίες 3 προσπάθειες απέτυχαν. Ελέγξτε τον σύνδεσμο iCal και επιβεβαιώστε τις κρατήσεις στην πλατφόρμα.</p>
                  )}
                  {f.history.length > 0 && (
                    <details className="mt-1 text-xs">
                      <summary className="cursor-pointer text-accent">Ιστορικό συγχρονισμών</summary>
                      <ol className="divide-y divide-border">
                        {f.history.map((run, index) => (
                          <li key={index} className="py-1">
                            {formatDateTime(run.at)} · {run.success ? "Επιτυχία" : "Αποτυχία"}
                            <div>Νέες {run.created} · Ενημερώσεις {run.updated} · Ακυρώσεις {run.cancelled} · Παραλείψεις {run.skipped}</div>
                          </li>
                        ))}
                      </ol>
                    </details>
                  )}
                </div>
                {canEdit && (
                  <Button size="icon" variant="ghost" className="size-8" aria-label="Αφαίρεση ημερολογίου" disabled={pending}
                    onClick={() => confirm("Αφαίρεση του ημερολογίου; Οι κρατήσεις που έφερε μένουν.") && run(() => api(`/api/calendars/${f.id}`, { method: "DELETE" }), { success: "Το ημερολόγιο αφαιρέθηκε" })}>
                    <Trash2 className="size-4" />
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
        {canEdit && (
          <>
            <CalendarConnect key={propertyId} propertyId={propertyId} />
            {feeds.length > 0 && (
              <Button variant="outline" size="sm" className="justify-self-start" loading={sync.pending}
                onClick={() => sync.run(() => api<{ created: number; updated: number; cancelled: number; errors: string[] }>("/api/calendars/sync", { body: { propertyId, force: true } }), {
                  onSuccess: (r) => (r.errors.length ? toast.error(r.errors[0]) : toast.success(`Συγχρονισμός: ${summary(r)}`)),
                })}>
                <RefreshCw /> Συγχρονισμός τώρα
              </Button>
            )}
          </>
        )}
      </div>

      <div className="grid gap-2 border-t border-border pt-4">
        <div className="font-medium">Αποστολή διαθεσιμότητας στις πλατφόρμες</div>
        <p className="text-[13px] text-muted-foreground">
          Βάλτε αυτόν τον σύνδεσμο στο Airbnb και στο Booking.com («Εισαγωγή ημερολογίου»), ώστε οι κρατήσεις που περνάτε εδώ (απευθείας, τηλέφωνο, άλλη πλατφόρμα) να κλείνουν τις ημερομηνίες και εκεί.
        </p>
        {exportUrl ? (
          <div className="grid gap-2">
            <Input readOnly value={exportUrl} onFocus={(e) => e.currentTarget.select()} className="font-mono text-xs" aria-label="Σύνδεσμος εξαγωγής iCal" />
            <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" onClick={async () => {
              try { await navigator.clipboard.writeText(exportUrl); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { toast.error("Επιλέξτε και αντιγράψτε τον σύνδεσμο"); }
            }}>{copied ? <Check /> : <Copy />} {copied ? "Αντιγράφηκε" : "Αντιγραφή"}</Button>
            {canEdit && (
              <Button variant="ghost" size="sm" disabled={pending}
                onClick={() => confirm("Νέος σύνδεσμος; Ο παλιός θα σταματήσει να λειτουργεί και πρέπει να ενημερώσετε τις πλατφόρμες.") && run(() => api(`/api/properties/${propertyId}/calendars/export`, { method: "POST" }), { success: "Δημιουργήθηκε νέος σύνδεσμος" })}>
                Νέος σύνδεσμος
              </Button>
            )}
            </div>
          </div>
        ) : canEdit ? (
          <Button variant="outline" size="sm" className="justify-self-start" loading={pending}
            onClick={() => run(() => api(`/api/properties/${propertyId}/calendars/export`, { method: "POST" }), { success: "Ο σύνδεσμος δημιουργήθηκε" })}>
            Δημιουργία συνδέσμου iCal
          </Button>
        ) : (
          <p className="text-[13px] text-muted-foreground">Δεν έχει δημιουργηθεί σύνδεσμος.</p>
        )}
      </div>
    </div>
  );
}
