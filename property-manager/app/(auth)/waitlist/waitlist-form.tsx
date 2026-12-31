"use client";

import { CheckCircle2, Copy, Share2 } from "lucide-react";
import { useActionState, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { WAITLIST_PLATFORM_GROUPS } from "@/lib/waitlist-options";
import { waitlistAction, type AuthFormState } from "../actions";


/** Optional details, folded away so the form looks short. */
const MORE_FIELDS = ["phone", "city", "propertiesCount", "regime", "platforms", "message"];

export function WaitlistForm({ source, referral }: { source?: string | null; referral?: string | null }) {
  const [state, action, pending] = useActionState<AuthFormState, FormData>(waitlistAction, {});
  const err = state.fieldErrors ?? {};
  const v = state.values ?? {};
  const [device, setDevice] = useState(v.device ?? "");

  // Approved at once: on to the sign-up page with the personal link.
  useEffect(() => {
    if (state.next) window.location.assign(state.next);
  }, [state.next]);

  if (state.done && state.next) {
    return (
      <div className="mt-8 rounded-xl border border-border bg-surface p-5" role="status">
        <CheckCircle2 className="size-6 text-success" />
        <p className="mt-3 font-medium">Εγκρίθηκε! Πάμε να φτιάξετε τον λογαριασμό σας…</p>
        <p className="mt-1 text-sm text-muted-foreground">
          Αν δεν ανοίξει μόνο του, <a href={state.next} className="font-medium text-foreground underline">πατήστε εδώ</a>.
        </p>
      </div>
    );
  }

  if (state.done) {
    return (
      <div className="mt-8 rounded-xl border border-border bg-surface p-5" role="status">
        <CheckCircle2 className="size-6 text-success" />
        <p className="mt-3 font-medium">Σας καταχωρίσαμε στη λίστα αναμονής!</p>
        <p className="mt-1 text-sm text-muted-foreground">
          Μόλις ανοίξει θέση θα λάβετε email με τον σύνδεσμο εγγραφής. Ελέγξτε και τα ανεπιθύμητα (spam).
        </p>
        <ShareWithFriend />
      </div>
    );
  }

  return (
    <form action={action} className="mt-5 grid gap-4">
      <input type="hidden" name="source" value={v.source ?? source ?? ""} />
      <input type="hidden" name="referralCode" value={v.referralCode ?? referral ?? ""} />
      {/* Honeypot: hidden from people, filled in by bots. */}
      <div aria-hidden className="absolute -left-[9999px] h-0 overflow-hidden">
        <label htmlFor="website">Website</label>
        <input id="website" name="website" tabIndex={-1} autoComplete="off" />
      </div>
      <Field label="Ονοματεπώνυμο" htmlFor="name" error={err.name}>
        <Input id="name" name="name" autoComplete="name" required defaultValue={v.name} aria-invalid={!!err.name} />
      </Field>
      <Field label="Email" htmlFor="email" error={err.email}>
        <Input id="email" name="email" type="email" autoComplete="email" required defaultValue={v.email} aria-invalid={!!err.email} />
      </Field>
      <Field label="Τι κινητό έχετε;" htmlFor="device" error={err.device} hint={device === "IPHONE" ? "Η εφαρμογή για iPhone έρχεται αργότερα· μέχρι τότε δουλεύει κανονικά από τον browser του κινητού." : undefined}>
        <Select id="device" name="device" value={device} onChange={(e) => setDevice(e.target.value)}>
          <option value="">—</option>
          <option value="ANDROID">Android</option>
          <option value="IPHONE">iPhone</option>
          <option value="NONE">Θα το δοκιμάσω μόνο στον υπολογιστή</option>
        </Select>
      </Field>
      {device === "ANDROID" && (
        <Field
          label="Gmail για το Google Play (αν διαφέρει)"
          htmlFor="playEmail"
          error={err.playEmail}
          hint="Η εφαρμογή Android ετοιμάζεται. Μόλις βγει, σας προσθέτουμε ως δοκιμαστή με τον λογαριασμό Google του κινητού σας. Μέχρι τότε όλα δουλεύουν από τον browser."
        >
          <Input id="playEmail" name="playEmail" type="email" defaultValue={v.playEmail} placeholder="…@gmail.com" aria-invalid={!!err.playEmail} />
        </Field>
      )}
      <details className="group rounded-xl border border-border bg-surface px-4 py-3" open={MORE_FIELDS.some((f) => err[f])}>
        <summary className="cursor-pointer text-sm font-medium">Πείτε μας λίγα περισσότερα <span className="font-normal text-muted-foreground">(προαιρετικά)</span></summary>
        <div className="mt-4 grid gap-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Τηλέφωνο (προαιρετικό)" htmlFor="phone" error={err.phone}>
              <Input id="phone" name="phone" type="tel" autoComplete="tel" defaultValue={v.phone} />
            </Field>
            <Field label="Πόλη / περιοχή" htmlFor="city" error={err.city}>
              <Input id="city" name="city" autoComplete="address-level2" defaultValue={v.city} />
            </Field>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Πόσα ακίνητα έχετε;" htmlFor="propertiesCount" error={err.propertiesCount}>
              <Input id="propertiesCount" name="propertiesCount" type="number" inputMode="numeric" min={1} max={1000} defaultValue={v.propertiesCount} aria-invalid={!!err.propertiesCount} />
            </Field>
            <Field label="Φορολογικά" htmlFor="regime" error={err.regime}>
              <Select id="regime" name="regime" defaultValue={v.regime ?? ""}>
                <option value="">—</option>
                <option value="INDIVIDUAL">Ιδιώτης</option>
                <option value="BUSINESS">Επιχείρηση (με έναρξη)</option>
              </Select>
            </Field>
          </div>
          <fieldset className="grid gap-2">
            <legend className="mb-1.5 text-[13px] font-medium">Πού έχετε τις κρατήσεις σας; <span className="font-normal text-muted-foreground">(όσα ισχύουν)</span></legend>
            {WAITLIST_PLATFORM_GROUPS.map((group) => (
              <div key={group.label} className="grid gap-1.5">
                <span className="text-xs text-muted-foreground">{group.label}</span>
                <div className="flex flex-wrap gap-2">
                  {group.options.map(([value, label]) => (
                    <label key={value} className="flex cursor-pointer items-center gap-2 rounded-lg border border-border bg-surface px-3 py-2 text-sm has-[:checked]:border-accent has-[:checked]:bg-accent-soft">
                      <input type="checkbox" name="platforms" value={value} defaultChecked={v.platforms?.split(",").includes(value)} className="size-4 accent-[var(--color-accent)]" />
                      {label}
                    </label>
                  ))}
                </div>
              </div>
            ))}
          </fieldset>
          <Field label="Κάτι που θέλετε να μας πείτε; (προαιρετικό)" htmlFor="message" error={err.message}>
            <Textarea id="message" name="message" rows={3} maxLength={1000} defaultValue={v.message} placeholder="π.χ. άλλη πλατφόρμα ή channel manager που χρησιμοποιείτε, τι σας δυσκολεύει σήμερα στη διαχείριση" />
          </Field>
        </div>
      </details>
      <div className="grid gap-1.5">
        <label className="flex items-start gap-2.5 text-sm">
          <input type="checkbox" name="consent" required defaultChecked={v.consent === "on"} className="mt-0.5 size-4 shrink-0 accent-[var(--color-accent)]" aria-invalid={!!err.consent} />
          <span>
            Συμφωνώ να με ειδοποιήσετε για τη δοκιμή (<a href="/privacy" target="_blank" className="underline underline-offset-4">πολιτική απορρήτου</a>).
          </span>
        </label>
        {err.consent && <p className="text-xs text-danger" role="alert">{err.consent}</p>}
      </div>
      {state.error && (
        <p className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger" role="alert">
          {state.error}
        </p>
      )}
      <Button type="submit" size="lg" loading={pending} className="mt-1">
        Θέλω να το δοκιμάσω
      </Button>
    </form>
  );
}

const SHARE_URL = "https://aivrachychronia.vercel.app/waitlist?utm_source=share";
const SHARE_TEXT = "Βρήκα μια εφαρμογή για Airbnb και Booking που συμπληρώνει μόνη της τη δήλωση στην ΑΑΔΕ και δείχνει πόσα σου μένουν καθαρά. Είναι δωρεάν μέχρι το τέλος Μαρτίου 2027, ρίξε μια ματιά:";

/** After joining: send the page to another host (Viber, WhatsApp, Messenger, or the phone's share sheet). */
function ShareWithFriend() {
  const [copied, setCopied] = useState(false);
  const full = `${SHARE_TEXT} ${SHARE_URL}`;
  const canShare = typeof navigator !== "undefined" && "share" in navigator;
  const links = [
    ["Viber", `viber://forward?text=${encodeURIComponent(full)}`],
    ["WhatsApp", `https://wa.me/?text=${encodeURIComponent(full)}`],
    ["Messenger", `fb-messenger://share?link=${encodeURIComponent(SHARE_URL)}`],
  ] as const;
  return (
    <div className="mt-5 border-t border-border pt-4">
      <p className="text-sm font-medium">Ξέρετε κι άλλον οικοδεσπότη που παιδεύεται με τις δηλώσεις;</p>
      <p className="mt-0.5 text-[13px] text-muted-foreground">Στείλτε του τη σελίδα· θα σας ευχαριστεί.</p>
      <div className="mt-3 flex flex-wrap gap-2">
        {canShare && (
          <Button type="button" size="sm" onClick={() => navigator.share({ text: SHARE_TEXT, url: SHARE_URL }).catch(() => {})}>
            <Share2 /> Αποστολή
          </Button>
        )}
        {links.map(([label, href]) => (
          <Button key={label} asChild size="sm" variant="outline">
            <a href={href} target="_blank" rel="noreferrer">{label}</a>
          </Button>
        ))}
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={() => {
            void navigator.clipboard?.writeText(full).then(() => setCopied(true));
          }}
        >
          <Copy /> {copied ? "Αντιγράφηκε" : "Αντιγραφή"}
        </Button>
      </div>
    </div>
  );
}
