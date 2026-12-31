import { Bot, CalendarCheck2, FileCheck2, UserCheck, Wallet } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { BENEFITS } from "@/lib/marketing";
import { PRICE_SUMMARY } from "@/lib/services/billing";
import { isAutoApprove } from "@/lib/services/waitlist";
import { WaitlistForm } from "./waitlist-form";
import { normalizeReferralCode, REFERRAL_MONTHS } from "@/lib/services/referrals";

export const metadata: Metadata = {
  title: "Δοκιμάστε δωρεάν",
  description: "Η εφαρμογή για Έλληνες οικοδεσπότες βραχυχρόνιας μίσθωσης: κρατήσεις από όλες τις πλατφόρμες, ΑΑΔΕ, φόροι, check-in και βοηθός AI. Δωρεάν έως το τέλος Μαρτίου 2027.",
};

const FAQ: [string, string][] = [
  ["Βλέπετε τους κωδικούς μου στο Taxisnet;", "Όχι, ποτέ. Η εφαρμογή συμπληρώνει τη φόρμα της ΑΑΔΕ στη δική σας οθόνη· εσείς ελέγχετε και πατάτε την υποβολή. Κωδικούς δεν ζητάμε και δεν κρατάμε."],
  ["Πόσο θα κοστίζει μετά τον Μάρτιο του 2027;", `${PRICE_SUMMARY}, μόνο για τους μήνες που έχει κρατήσεις: ένα εποχικό κατάλυμα δεν πληρώνει τον χειμώνα. Χωρίς δέσμευση, ακύρωση με ένα κλικ. Πριν από οποιαδήποτε χρέωση σας ενημερώνουμε με email.`],
  ["Κι αν δεν μου αρέσει;", "Σταματάτε όποτε θέλετε και κατεβάζετε όλα τα δεδομένα σας με ένα κουμπί."],
  ["Ποιος είναι πίσω από την εφαρμογή;", "Μια μικρή ομάδα οικοδεσποτών στην Ελλάδα. Τη φτιάξαμε για τα δικά μας καταλύματα και τη βελτιώνουμε με ό,τι μας λένε οι χρήστες."],
];

const ICONS = { calendar: CalendarCheck2, net: Wallet, aade: FileCheck2, checkin: UserCheck, ai: Bot } as const;

/** Where the visitor came from: utm_source, or an ad click (gclid / fbclid). */
function sourceOf(params: Record<string, string | string[] | undefined>) {
  const first = (k: string) => (Array.isArray(params[k]) ? params[k]![0] : params[k]) as string | undefined;
  return first("utm_source") ?? (first("gclid") ? "google-ads" : first("fbclid") ? "facebook" : null);
}

export default async function WaitlistPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const [source, auto] = [sourceOf(params), await isAutoApprove()];
  // «Φέρτε έναν φίλο»: the code of the friend's link.
  const referral = normalizeReferralCode(Array.isArray(params.ref) ? params.ref[0] : params.ref);
  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">Η δήλωση στην ΑΑΔΕ γεμίζει μόνη της.</h1>
      <p className="mt-2 text-[15px] text-muted-foreground">Και ξέρετε πόσα σας μένουν καθαρά από κάθε κράτηση Airbnb και Booking.</p>

      {/* 45-second tour of the real app: muted, loops, plays inline on phones. */}
      <video
        className="mx-auto mt-5 aspect-[9/16] w-full max-w-[260px] rounded-2xl bg-muted shadow-md"
        src="/media/tour.mp4"
        poster="/media/tour-poster.jpg"
        autoPlay
        muted
        loop
        playsInline
        controls
        preload="metadata"
        aria-label="Βίντεο 45 δευτερολέπτων: η εφαρμογή Βραχυχρόνια.ai στο κινητό"
      />

      <ul className="mt-5 grid gap-3" aria-label="Τι κάνει για εσάς">
        {BENEFITS.map((b) => {
          const Icon = ICONS[b.key];
          return (
            <li key={b.key} className="flex items-center gap-3 text-[15px]">
              <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent">
                <Icon className="size-4" />
              </span>
              <span className="font-medium">{b.title}</span>
            </li>
          );
        })}
      </ul>

      <h2 className="mt-8 text-lg font-semibold tracking-tight">Η δήλωση στην ΑΑΔΕ, σε 20 δευτερόλεπτα</h2>
      <p className="mt-1 text-sm text-muted-foreground">Πατάτε ένα κουμπί και η φόρμα της ΑΑΔΕ γεμίζει από την κράτηση. Εσείς ελέγχετε και υποβάλλετε.</p>
      <video
        className="mx-auto mt-3 aspect-[9/16] w-full max-w-[260px] rounded-2xl bg-muted shadow-md"
        src="/media/aade.mp4"
        poster="/media/aade-poster.jpg"
        autoPlay
        muted
        loop
        playsInline
        controls
        preload="metadata"
        aria-label="Βίντεο 20 δευτερολέπτων: η δήλωση στην ΑΑΔΕ γεμίζει μόνη της"
      />

      <p className="mt-5 rounded-lg bg-accent-soft px-3 py-2 text-sm font-medium text-accent">Δωρεάν μέχρι το τέλος Μαρτίου 2027. Χωρίς κάρτα.</p>

      <h2 className="mt-8 text-lg font-semibold tracking-tight">Θέλω να το δοκιμάσω</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        {auto ? "Συμπληρώστε όνομα και email: στο επόμενο βήμα φτιάχνετε αμέσως τον λογαριασμό σας." : "Θα σας στείλουμε email με τον σύνδεσμο εγγραφής."}
      </p>
      {referral && (
        <p className="mt-3 rounded-lg bg-success-soft px-3 py-2 text-sm text-success">
          🎁 Ήρθατε με σύνδεσμο φίλου: όταν προσθέσετε το πρώτο σας κατάλυμα, παίρνετε {REFERRAL_MONTHS} επιπλέον μήνες δωρεάν από τον Απρίλιο του 2027.
        </p>
      )}
      <WaitlistForm source={source} referral={referral} />
      <h2 className="mt-10 text-lg font-semibold tracking-tight">Συχνές ερωτήσεις</h2>
      <div className="mt-2 divide-y divide-border rounded-xl border border-border bg-surface">
        {FAQ.map(([q, a]) => (
          <details key={q} className="group px-4 py-3">
            <summary className="cursor-pointer list-none text-sm font-medium marker:hidden">
              <span className="mr-1 inline-block text-muted-foreground transition-transform group-open:rotate-90">›</span> {q}
            </summary>
            <p className="mt-2 text-sm text-muted-foreground">{a}</p>
          </details>
        ))}
      </div>

      <p className="mt-6 text-sm text-muted-foreground">
        Έχετε ήδη λογαριασμό;{" "}
        <Link href="/login" className="font-medium text-foreground underline-offset-4 hover:underline">
          Σύνδεση
        </Link>
      </p>
    </>
  );
}
