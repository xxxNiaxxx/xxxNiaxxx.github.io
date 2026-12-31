/** A UI hint only. The server independently checks every URL and redirect. */
export function calendarProvider(value: string) {
  try {
    const url = new URL(value.trim().replace(/^webcal:/i, "https:"));
    if (url.protocol !== "https:" || url.username || url.password) return null;
    const host = url.hostname;
    if (/(^|\.)booking\.com$/.test(host)) return "BOOKING_COM";
    if (/(^|\.)airbnb\.(com|gr|co\.uk|de|fr|it|es)$/.test(host)) return "AIRBNB";
  } catch {
    return null;
  }
  return null;
}

export function connectionMessage(result: { error?: string; created: number; updated: number; skipped: number; cancelled: number }) {
  if (result.error) return result.error + " Ο σύνδεσμος αποθηκεύτηκε. Δοκιμάστε «Συγχρονισμός τώρα» ή αφαιρέστε τον πριν τον αντικαταστήσετε.";
  const changes = result.created + result.updated + result.cancelled;
  const summary = changes
    ? `Νέες κρατήσεις: ${result.created} · Αλλαγές: ${result.updated} · Ακυρώσεις: ${result.cancelled}.`
    : "Δεν προέκυψαν νέες κρατήσεις ή αλλαγές.";
  return (result.skipped ? `Παραλείφθηκαν ${result.skipped} συμβάντα. Ελέγξτε το ημερολόγιο. ` : "Το ημερολόγιο διαβάστηκε. ") + summary;
}
