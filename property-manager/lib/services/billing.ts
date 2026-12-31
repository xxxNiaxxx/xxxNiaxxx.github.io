import { dateToISO, zonedDateTime, zonedISODate } from "@/lib/dates";
import Stripe from "stripe";
import { db } from "@/lib/db";
import { isPlatformAdmin, sendEmail } from "@/lib/email";
import { AppError } from "@/lib/errors";
import { hasRole, type OrgContext } from "@/lib/permissions";
import { assertNotDemo } from "@/lib/demo";

/**
 * Subscriptions, paid by card through Stripe Checkout; cards, invoices and
 * cancellation in the Stripe customer portal. Everyone uses the app free
 * until the end of March 2027; subscribing earlier starts the first charge on
 * 1 April 2027.
 *
 * Price, graduated (PROPERTY_PRICE_TIERS): 12 € a month for each of the
 * first 2 properties, 10 € for the 3rd–5th, 8 € from the 6th, only for the
 * months a property has stays, plus 3 € for every extra room rented
 * separately under the same registry number (ενοικιαζόμενα δωμάτια). A
 * property marked «Ανενεργό» is never charged.
 * Stripe bills each period in advance, so the daily job sets the quantities
 * from the stays of the coming period (the one after currentPeriodEnd).
 *
 * Environment: STRIPE_SECRET_KEY, STRIPE_PRICE_ID (monthly, per unit,
 * «graduated» tiers: 1–2 → 12 €, 3–5 → 10 €, 6+ → 8 €), STRIPE_ROOM_PRICE_ID
 * (3 €, monthly, per unit), STRIPE_WEBHOOK_SECRET. The quantity sent to
 * Stripe is still the number of properties; Stripe applies the tiers.
 */
export const FREE_UNTIL = new Date("2027-04-01T00:00:00+03:00");
/** Graduated: each tier's price applies to the properties within it (must match the Stripe price). */
export const PROPERTY_PRICE_TIERS = [
  { upTo: 2, price: 12 },
  { upTo: 5, price: 10 },
  { upTo: Infinity, price: 8 },
] as const;
export const PRICE_PER_PROPERTY = PROPERTY_PRICE_TIERS[0].price;
export const PRICE_PER_EXTRA_ROOM = 3;
/** One line for the pages and emails that state the price. */
export const PRICE_SUMMARY = "12 € τον μήνα ανά κατάλυμα· από το 3ο κατάλυμα 10 € και από το 6ο 8 €";

/** Price of the n-th property (1-based) charged in a month. */
export const nthPropertyPrice = (n: number) => PROPERTY_PRICE_TIERS.find((t) => n <= t.upTo)!.price;

/** Monthly price of `count` properties (without extra rooms). */
export const propertiesMonthlyPrice = (count: number) => Array.from({ length: Math.max(0, count) }, (_, i) => nthPropertyPrice(i + 1)).reduce((a, b) => a + b, 0);

/** Monthly price of one property with stays that month: its tier price (n-th charged property) plus its extra rooms. */
export const propertyMonthlyPrice = (rentalUnits: number, n = 1) => nthPropertyPrice(n) + Math.max(0, rentalUnits - 1) * PRICE_PER_EXTRA_ROOM;
/** Statuses that keep access: past_due while Stripe retries the card. */
const PAID_STATUSES = new Set(["active", "trialing", "past_due"]);

export const billingConfigured = () => !!process.env.STRIPE_SECRET_KEY && !!process.env.STRIPE_PRICE_ID;

let stripeOverride: Stripe | null = null;
let stripeClient: Stripe | null = null;
/** Tests use a fake client. */
export function setStripeForTests(client: unknown) {
  stripeOverride = client as Stripe | null;
}
function stripe() {
  if (stripeOverride) return stripeOverride;
  if (!process.env.STRIPE_SECRET_KEY) throw new AppError("BAD_REQUEST", "Οι πληρωμές δεν έχουν ρυθμιστεί ακόμη.");
  stripeClient ??= new Stripe(process.env.STRIPE_SECRET_KEY);
  return stripeClient;
}

/** For «Φέρτε έναν φίλο» (lib/services/referrals.ts). */
export const stripeForReferrals = () => stripe();

/** Same day `months` later on the Athens calendar (free use always ends at midnight in Greece). */
export const addFreeMonths = (d: Date, months: number) => {
  const [y, m, day] = zonedISODate(d).split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1 + months, day));
  return zonedDateTime(dateToISO(t));
};

/** Preserve earned months even when the previous campaign end was stored in the database. */
export function freeUntilOf(org: { freeUntil?: Date | null; referralMonths?: number }) {
  const minimum = org.referralMonths ? addFreeMonths(FREE_UNTIL, org.referralMonths) : FREE_UNTIL;
  return org.freeUntil && org.freeUntil > minimum ? org.freeUntil : minimum;
}

type BillingOrg = {
  id: string;
  billingExempt: boolean;
  subscriptionStatus: string | null;
  currentPeriodEnd: Date | null;
  freeUntil?: Date | null;
};

/** Organizations owned by one of the app's administrators never pay. */
async function ownedByPlatformAdmin(organizationId: string) {
  const owners = await db.organizationMember.findMany({ where: { organizationId, role: "OWNER" }, select: { user: { select: { email: true } } } });
  return owners.some((o) => isPlatformAdmin(o.user.email));
}

/** Can the organization use the app right now? */
export async function hasAccess(org: BillingOrg, now = new Date()) {
  if (now < freeUntilOf(org) || org.billingExempt) return true;
  if (org.subscriptionStatus && PAID_STATUSES.has(org.subscriptionStatus)) return true;
  // Cancelled: paid until the end of the period.
  if (org.currentPeriodEnd && org.currentPeriodEnd > now) return true;
  return ownedByPlatformAdmin(org.id);
}

/** For requireOrganizationMember: a clear message instead of the app when the free period is over and nothing is paid. */
export async function assertAccess(organizationId: string, now = new Date()) {
  if (now < FREE_UNTIL) return;
  const org = await db.organization.findUniqueOrThrow({ where: { id: organizationId }, select: { id: true, billingExempt: true, subscriptionStatus: true, currentPeriodEnd: true, freeUntil: true, referralMonths: true } });
  if (!(await hasAccess(org, now))) {
    throw new AppError("PAYMENT_REQUIRED", "Η δωρεάν περίοδος έληξε. Ο ιδιοκτήτης του λογαριασμού μπορεί να ενεργοποιήσει τη συνδρομή από την ιστοσελίδα.");
  }
}

const activeProperties = (organizationId: string) => db.property.count({ where: { organizationId, status: "ACTIVE" } });

const addMonth = (d: Date) => {
  const r = new Date(d);
  r.setUTCMonth(r.getUTCMonth() + 1);
  // Stripe clamps a 31st anchor to the last day of a shorter month.
  if (r.getUTCDate() !== d.getUTCDate()) r.setUTCDate(0);
  return r;
};

const athensDay = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Athens" }).format(d);

/** The period the next charge pays for: after the current period, else from the end of the free use (1 April 2027 or later) or from now. */
export function nextBillingPeriod(org: { currentPeriodEnd: Date | null; freeUntil?: Date | null }, now = new Date()) {
  const free = freeUntilOf(org);
  const start = org.currentPeriodEnd && org.currentPeriodEnd > now ? org.currentPeriodEnd : now < free ? free : now;
  return { start, end: addMonth(start) };
}

/** Active properties with at least one night (not cancelled) in [start, end), with their price. */
export async function billableProperties(organizationId: string, start: Date, end: Date) {
  const rows = await db.property.findMany({
    where: { organizationId, status: "ACTIVE", reservations: { some: { status: { not: "CANCELLED" }, checkIn: { lt: end }, checkOut: { gt: start } } } },
    select: { id: true, name: true, rentalUnits: true },
    orderBy: { name: "asc" },
  });
  // Tiers go in name order; the total is the same whichever property takes which tier.
  return rows.map((p, i) => ({ ...p, price: propertyMonthlyPrice(p.rentalUnits, i + 1) }));
}

/** Stripe quantities for those properties: one unit per property (tiered price), one 3 € unit per extra room. */
export function quantitiesFor(properties: { rentalUnits: number }[]) {
  return {
    properties: properties.length,
    extraRooms: properties.reduce((a, p) => a + Math.max(0, p.rentalUnits - 1), 0),
  };
}

/** What the billing page shows. */
export async function billingState(ctx: OrgContext, now = new Date()) {
  const org = await db.organization.findUniqueOrThrow({ where: { id: ctx.organizationId } });
  const period = nextBillingPeriod(org, now);
  const [properties, adminOwned, billable] = await Promise.all([activeProperties(org.id), ownedByPlatformAdmin(org.id), billableProperties(org.id, period.start, period.end)]);
  const paid = !!org.subscriptionStatus && PAID_STATUSES.has(org.subscriptionStatus);
  return {
    configured: billingConfigured(),
    canManage: hasRole(ctx, "ADMIN"),
    exempt: org.billingExempt || adminOwned,
    freePeriod: now < freeUntilOf(org),
    freeUntil: athensDay(new Date(freeUntilOf(org).getTime() - 1)),
    hasAccess: await hasAccess(org, now),
    subscribed: paid,
    status: org.subscriptionStatus,
    quantity: org.subscriptionQuantity,
    currentPeriodEnd: org.currentPeriodEnd?.toISOString() ?? null,
    cancelAtPeriodEnd: org.cancelAtPeriodEnd,
    hasCustomer: !!org.stripeCustomerId,
    activeProperties: properties,
    pricePerProperty: PRICE_PER_PROPERTY,
    pricePerExtraRoom: PRICE_PER_EXTRA_ROOM,
    /** What the next charge would be, from the stays already booked for that period. */
    nextPeriod: { from: athensDay(period.start), to: athensDay(new Date(period.end.getTime() - 1)) },
    nextProperties: billable,
    nextTotal: billable.reduce((a, p) => a + p.price, 0),
  };
}
export type BillingState = Awaited<ReturnType<typeof billingState>>;

function requireManager(ctx: OrgContext) {
  if (!hasRole(ctx, "ADMIN")) throw new AppError("FORBIDDEN", "Τη συνδρομή τη διαχειρίζονται ο ιδιοκτήτης και οι διαχειριστές");
}

/** Stripe line items for the properties with stays in the coming period (Checkout needs at least one unit). */
function lineItems(q: { properties: number; extraRooms: number }) {
  const items = [{ price: process.env.STRIPE_PRICE_ID!, quantity: Math.max(1, q.properties) }];
  if (q.extraRooms > 0 && process.env.STRIPE_ROOM_PRICE_ID) items.push({ price: process.env.STRIPE_ROOM_PRICE_ID, quantity: q.extraRooms });
  return items;
}

/** Stripe Checkout for a new subscription, sized from the stays of the first paid period. */
export async function startCheckout(ctx: OrgContext, user: { email: string; name?: string | null }, origin: string, now = new Date()) {
  requireManager(ctx);
  assertNotDemo(user.email);
  if (!billingConfigured() && !stripeOverride) throw new AppError("BAD_REQUEST", "Οι πληρωμές δεν έχουν ρυθμιστεί ακόμη.");
  const org = await db.organization.findUniqueOrThrow({ where: { id: ctx.organizationId } });
  if (org.subscriptionStatus && PAID_STATUSES.has(org.subscriptionStatus)) throw new AppError("CONFLICT", "Υπάρχει ήδη ενεργή συνδρομή.");
  const remaining = freeUntilOf(org).getTime() - now.getTime();
  // Stripe requires a trial end at least 48 hours ahead. Never fall back to an immediate charge.
  if (remaining > 0 && remaining <= 50 * 3_600_000) {
    throw new AppError("BAD_REQUEST", "Η δωρεάν περίοδος λήγει σύντομα. Ενεργοποιήστε τη συνδρομή μετά τη λήξη της για να μην χρεωθείτε νωρίτερα.");
  }
  let customer = org.stripeCustomerId;
  if (!customer) {
    customer = (await stripe().customers.create({ email: user.email, name: org.name, metadata: { organizationId: org.id } })).id;
    await db.organization.update({ where: { id: org.id }, data: { stripeCustomerId: customer } });
  }
  const first = nextBillingPeriod(org, now);
  const session = await stripe().checkout.sessions.create({
    mode: "subscription",
    customer,
    client_reference_id: org.id,
    line_items: lineItems(quantitiesFor(await billableProperties(org.id, first.start, first.end))),
    subscription_data: {
      metadata: { organizationId: org.id },
      ...(remaining > 0 ? { trial_end: Math.floor(freeUntilOf(org).getTime() / 1000) } : {}),
    },
    customer_update: { name: "auto", address: "auto" },
    billing_address_collection: "required",
    tax_id_collection: { enabled: true },
    allow_promotion_codes: true,
    locale: "el",
    success_url: `${origin}/billing?done=1`,
    cancel_url: `${origin}/billing`,
  });
  if (!session.url) throw new Error("Stripe returned no checkout URL");
  return { url: session.url };
}

/** Stripe's customer portal: card, invoices, cancellation. */
export async function openPortal(ctx: OrgContext, origin: string) {
  requireManager(ctx);
  const org = await db.organization.findUniqueOrThrow({ where: { id: ctx.organizationId } });
  if (!org.stripeCustomerId) throw new AppError("BAD_REQUEST", "Δεν υπάρχει συνδρομή ακόμη.");
  const session = await stripe().billingPortal.sessions.create({ customer: org.stripeCustomerId, return_url: `${origin}/billing`, locale: "el" });
  return { url: session.url };
}

// ─── Webhook ─────────────────────────────────────────────────────────

/** Verifies the signature of a webhook request (STRIPE_WEBHOOK_SECRET). */
export function verifyWebhook(payload: string, signature: string | null) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret || !signature) throw new AppError("BAD_REQUEST", "Missing signature");
  try {
    return stripe().webhooks.constructEvent(payload, signature, secret);
  } catch {
    throw new AppError("BAD_REQUEST", "Invalid signature");
  }
}

function periodEnd(sub: Stripe.Subscription) {
  // Newer API versions keep the period on the items.
  const end = sub.items?.data?.[0]?.current_period_end ?? (sub as unknown as { current_period_end?: number }).current_period_end;
  return end ? new Date(end * 1000) : null;
}

async function saveSubscription(sub: Stripe.Subscription) {
  const customer = typeof sub.customer === "string" ? sub.customer : sub.customer.id;
  const org =
    (await db.organization.findFirst({ where: { OR: [{ stripeSubscriptionId: sub.id }, { stripeCustomerId: customer }] } })) ??
    (sub.metadata?.organizationId ? await db.organization.findUnique({ where: { id: sub.metadata.organizationId } }) : null);
  if (!org) return null;
  await db.organization.update({
    where: { id: org.id },
    data: {
      stripeCustomerId: customer,
      stripeSubscriptionId: sub.id,
      subscriptionStatus: sub.status,
      subscriptionQuantity: sub.items?.data?.[0]?.quantity ?? null,
      currentPeriodEnd: periodEnd(sub),
      cancelAtPeriodEnd: sub.cancel_at_period_end,
    },
  });
  return org.id;
}

/** Applies a Stripe event to the organization it belongs to. */
export async function handleStripeEvent(event: Stripe.Event) {
  switch (event.type) {
    case "checkout.session.completed": {
      const s = event.data.object;
      if (s.mode !== "subscription" || !s.subscription) return { handled: false };
      const sub = typeof s.subscription === "string" ? await stripe().subscriptions.retrieve(s.subscription) : s.subscription;
      if (s.client_reference_id && typeof s.customer === "string") {
        await db.organization.updateMany({ where: { id: s.client_reference_id, stripeCustomerId: null }, data: { stripeCustomerId: s.customer } });
      }
      return { handled: true, organizationId: await saveSubscription(sub) };
    }
    case "customer.subscription.created":
    case "customer.subscription.updated":
    case "customer.subscription.deleted":
      return { handled: true, organizationId: await saveSubscription(event.data.object) };
    default:
      return { handled: false };
  }
}

// ─── Daily jobs ──────────────────────────────────────────────────────

/**
 * Sets the quantities of the next charge from the stays of the coming period
 * (no proration: the current period is already paid). A month without stays
 * costs nothing.
 */
export async function syncSubscriptionQuantities(now = new Date()) {
  if (!billingConfigured() && !stripeOverride) return { skipped: true };
  const orgs = await db.organization.findMany({ where: { stripeSubscriptionId: { not: null }, subscriptionStatus: { in: [...PAID_STATUSES] } } });
  const roomPrice = process.env.STRIPE_ROOM_PRICE_ID;
  let updated = 0;
  for (const org of orgs) {
    const period = nextBillingPeriod(org, now);
    const q = quantitiesFor(await billableProperties(org.id, period.start, period.end));
    const sub = await stripe().subscriptions.retrieve(org.stripeSubscriptionId!);
    const main = sub.items.data.find((i) => i.price?.id === process.env.STRIPE_PRICE_ID) ?? sub.items.data[0];
    if (!main) continue;
    const rooms = roomPrice ? sub.items.data.find((i) => i.price?.id === roomPrice) : undefined;
    const items: Stripe.SubscriptionUpdateParams.Item[] = [];
    if (main.quantity !== q.properties) items.push({ id: main.id, quantity: q.properties });
    if (roomPrice) {
      if (rooms && q.extraRooms === 0) items.push({ id: rooms.id, deleted: true });
      else if (rooms && rooms.quantity !== q.extraRooms) items.push({ id: rooms.id, quantity: q.extraRooms });
      else if (!rooms && q.extraRooms > 0) items.push({ price: roomPrice, quantity: q.extraRooms });
    }
    if (!items.length) continue;
    await stripe().subscriptions.update(sub.id, { items, proration_behavior: "none" });
    await db.organization.update({ where: { id: org.id }, data: { subscriptionQuantity: q.properties } });
    updated++;
  }
  return { updated };
}

/** Days in March 2027 when owners without a subscription are reminded (the terms promise 30 days' notice). */
const REMINDER_DAYS = ["2027-03-01", "2027-03-24"];

/** "The free period ends on 31 March": to owners and administrators of organizations that have not subscribed. */
export async function sendFreePeriodReminders(origin: string, now = new Date()) {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Athens" }).format(now);
  const key = [...REMINDER_DAYS].reverse().find((d) => d <= today);
  if (!key || now >= FREE_UNTIL) return { sent: 0 };
  const orgs = await db.organization.findMany({
    where: {
      billingExempt: false,
      AND: [
        { OR: [{ billingReminderSent: null }, { billingReminderSent: { lt: key } }] },
        // NOT IN alone would also skip organizations with no status (SQL NULL).
        { OR: [{ subscriptionStatus: null }, { subscriptionStatus: { notIn: [...PAID_STATUSES] } }] },
      ],
    },
    include: { members: { where: { role: { in: ["OWNER", "ADMIN"] } }, include: { user: { select: { email: true } } } } },
  });
  let sent = 0;
  for (const org of orgs) {
    const emails = org.members.map((m) => m.user.email);
    if (emails.some((e) => isPlatformAdmin(e)) || !emails.length) continue;
    // Free months from referrals: their free use does not end on 31 March.
    if (freeUntilOf(org) > FREE_UNTIL) continue;
    const units = await db.property.findMany({ where: { organizationId: org.id, status: "ACTIVE" }, select: { rentalUnits: true } });
    const properties = Math.max(1, units.length);
    const fullMonth = units.length ? units.reduce((a, p, i) => a + propertyMonthlyPrice(p.rentalUnits, i + 1), 0) : PRICE_PER_PROPERTY;
    await sendEmail({
      to: emails,
      subject: "Η δωρεάν περίοδος λήγει στις 31 Μαρτίου",
      text:
        `Η εφαρμογή είναι δωρεάν για το «${org.name}» μέχρι τις 31 Μαρτίου 2027.\n\n` +
        `Από 1 Απριλίου 2027 η συνδρομή είναι ${PRICE_SUMMARY}, μόνο για τους μήνες που έχει κρατήσεις ` +
        `(+${PRICE_PER_EXTRA_ROOM} € για κάθε επιπλέον δωμάτιο στον ίδιο ΑΜΑ). Για τα ${properties} ` +
        `${properties === 1 ? "κατάλυμά" : "καταλύματά"} σας, έναν μήνα με κρατήσεις σε όλα: ${fullMonth} €. Δεν χρεώνεστε τίποτα αν δεν ` +
        "ενεργοποιήσετε συνδρομή· αν την ενεργοποιήσετε τώρα, η πρώτη χρέωση γίνεται 1 Απριλίου.\n\n" +
        "Χωρίς συνδρομή, από 1 Απριλίου βλέπετε μόνο τη σελίδα συνδρομής και μπορείτε να εξαγάγετε όλα τα δεδομένα σας.",
      action: { label: "Συνδρομή", url: `${origin}/billing` },
    });
    await db.organization.update({ where: { id: org.id }, data: { billingReminderSent: key } });
    sent++;
  }
  return { sent };
}

// ─── Administrators ──────────────────────────────────────────────────

/** All organizations with their subscription, for the app's administrators. */
export async function listOrganizationsForAdmin() {
  const orgs = await db.organization.findMany({
    orderBy: { createdAt: "desc" },
    take: 500,
    include: {
      members: { where: { role: "OWNER" }, select: { user: { select: { email: true } } } },
      _count: { select: { properties: { where: { status: "ACTIVE" } }, reservations: true } },
    },
  });
  return orgs.map((o) => ({
    id: o.id,
    name: o.name,
    owners: o.members.map((m) => m.user.email),
    createdAt: o.createdAt.toISOString(),
    activeProperties: o._count.properties,
    reservations: o._count.reservations,
    status: o.subscriptionStatus,
    quantity: o.subscriptionQuantity,
    billingExempt: o.billingExempt,
  }));
}
export type AdminOrganization = Awaited<ReturnType<typeof listOrganizationsForAdmin>>[number];

export async function setBillingExempt(organizationId: string, exempt: boolean) {
  await db.organization.update({ where: { id: organizationId }, data: { billingExempt: exempt } });
  return { billingExempt: exempt };
}
