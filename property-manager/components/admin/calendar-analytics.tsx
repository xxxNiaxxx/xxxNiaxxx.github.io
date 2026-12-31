import { calendarAnalytics } from "@/lib/services/calendar-analytics";

const names: Record<string, string> = { AIRBNB: "Airbnb", BOOKING_COM: "Booking.com", OTHER: "Λοιπές", UNKNOWN: "Άγνωστη" };

export async function CalendarAnalytics() {
  const { properties, healthy, viewers, withoutSubmission, stages, platforms } = await calendarAnalytics();
  return (
    <section className="my-5 rounded-xl border border-border bg-surface p-4 text-sm">
      <h2 className="text-lg font-semibold">Σύνδεση ημερολογίων</h2>
      <p className="mt-1">Από τους {properties} οργανισμούς με ακίνητο, {healthy} έχουν τουλάχιστον ένα ημερολόγιο με επιτυχή τελευταία ανάγνωση.</p>
      <p className="my-3 text-xs text-muted-foreground">Τελευταίες 30 ημέρες από την έναρξη καταγραφής · χωρίς demo. Τα βήματα πριν από την υποβολή αφορούν μόνο το web. Οι υποβολές και η πρώτη ανάγνωση περιλαμβάνουν και την εφαρμογή κινητού.</p>
      {viewers > 0 && <p className="mb-3 rounded-lg bg-muted p-3">
        <strong>{withoutSubmission} από {viewers}</strong> χρήστες είδαν τον οδηγό χωρίς καταγεγραμμένη υποβολή στο ίδιο διάστημα.
      </p>}
      <table className="w-full text-right tabular-nums">
        <thead><tr><th className="text-left">Βήμα</th><th>Χρήστες</th><th>Φορές</th></tr></thead>
        <tbody>{stages.map(row => (
          <tr key={row.stage} className="border-t border-border">
            <th scope="row" className="py-2 text-left font-normal">{row.label}</th>
            <td>{row.users}</td><td>{row.total}</td>
          </tr>
        ))}</tbody>
      </table>
      <div className="mt-4 grid gap-2 sm:grid-cols-2">
        {platforms.filter(p => p.attempts || p.platform === "AIRBNB" || p.platform === "BOOKING_COM").map(p =>
          <div className="rounded-lg bg-muted p-3" key={p.platform}>
            <strong>{names[p.platform]}</strong> · {p.successes} επιτυχίες χωρίς παραλείψεις σε {p.attempts} υποβολές
          </div>)}
      </div>
      <p className="mt-3 text-xs text-muted-foreground">Κάθε χρήστης μετρά μία φορά ανά γραμμή. Οι επαναλήψεις περιλαμβάνονται στις «Φορές». Η επιτυχής ανάγνωση μπορεί να μην έχει νέες κρατήσεις.</p>
    </section>
  );
}
