import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { type EmailMessage, setEmailSenderForTests } from "@/lib/email";
import { registerAccount } from "@/lib/services/accounts";
import {
  approveEntry,
  isAutoApprove,
  setAutoApprove,
  deleteEntry,
  getWaitlistAccess,
  isRegistrationOpen,
  joinWaitlist,
  listWaitlist,
  rejectEntry,
  setRegistrationOpen,
  waitlistCsv,
} from "@/lib/services/waitlist";

const ORIGIN = "https://app.test";
let sent: EmailMessage[] = [];
let n = 0;
const newEmail = () => `tester${Date.now().toString(36)}${n++}@gmail.com`;
const tokenOf = (path: string) => new URL(path, ORIGIN).searchParams.get("access")!;

const form = (over: Record<string, unknown> = {}) => ({
  name: "Νίκος Παπαδόπουλος",
  email: newEmail(),
  phone: "",
  city: "Χανιά",
  propertiesCount: "2",
  platforms: ["BOOKING_COM", "AIRBNB", "VRBO"],
  regime: "INDIVIDUAL",
  device: "ANDROID",
  playEmail: "",
  message: "",
  consent: true,
  ...over,
});

describe("waitlist", () => {
  beforeAll(async () => {
    process.env.ADMIN_EMAILS = "owner@test.local";
    setEmailSenderForTests(async (m) => void sent.push(m));
    await db.waitlistEntry.deleteMany();
    await db.appSetting.deleteMany();
    // These tests are about approving by hand; automatic approval has its own test.
    await setAutoApprove(false);
  });
  afterAll(() => {
    setEmailSenderForTests(null);
    delete process.env.ADMIN_EMAILS;
  });
  beforeEach(() => {
    sent = [];
  });

  it("registration is closed by default: a new organization needs an approved link", async () => {
    expect(await isRegistrationOpen()).toBe(false);
    await expect(registerAccount({ name: "X", email: newEmail(), password: "password123", acceptTerms: true, organizationName: "X" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await setRegistrationOpen(true);
    await expect(registerAccount({ name: "Y", email: newEmail(), password: "password123", acceptTerms: true, organizationName: "Y" })).resolves.toMatchObject({ organizationId: expect.any(String) });
    await setRegistrationOpen(false);
  });

  it("joining needs consent and emails the applicant and the admins", async () => {
    await expect(joinWaitlist(form({ consent: false }), ORIGIN)).rejects.toMatchObject({ name: "ZodError" });
    await expect(joinWaitlist(form({ platforms: ["MYSPACE"] }), ORIGIN)).rejects.toMatchObject({ name: "ZodError" });
    const data = form();
    await joinWaitlist(data, ORIGIN);
    const entry = await db.waitlistEntry.findUniqueOrThrow({ where: { email: data.email } });
    expect(entry).toMatchObject({ status: "PENDING", propertiesCount: 2, platforms: ["BOOKING_COM", "AIRBNB", "VRBO"], device: "ANDROID", playEmail: data.email });
    expect(sent.map((m) => m.to)).toEqual([data.email, ["owner@test.local"]]);
    expect(sent[0].text).toContain("δωρεάν μέχρι το τέλος Μαρτίου 2027");
    expect(sent[1].action?.url).toBe(`${ORIGIN}/admin/waitlist`);

    // Asking again updates the same entry and sends nothing new.
    sent = [];
    await joinWaitlist({ ...data, city: "Ρέθυμνο" }, ORIGIN);
    expect(await db.waitlistEntry.count({ where: { email: data.email } })).toBe(1);
    expect((await db.waitlistEntry.findUniqueOrThrow({ where: { email: data.email } })).city).toBe("Ρέθυμνο");
    expect(sent).toHaveLength(0);
  });

  it("automatic approval: straight to the sign-up page, and the same link by email", async () => {
    await setAutoApprove(true);
    expect(await isAutoApprove()).toBe(true);
    sent = [];
    const data = form({ device: "IPHONE" });
    const { path } = await joinWaitlist(data, ORIGIN);
    expect(path).toMatch(/^\/register\?access=/);
    const entry = await db.waitlistEntry.findUniqueOrThrow({ where: { email: data.email } });
    expect(entry.status).toBe("APPROVED");
    // One email to the applicant, the approval with the same link; one to the admins.
    const mine = sent.filter((m) => m.to === data.email);
    expect(mine).toHaveLength(1);
    expect(mine[0].action?.url).toBe(`${ORIGIN}${path}`);
    expect(mine[0].text).toContain("καλώς ήρθατε");
    expect(await getWaitlistAccess(tokenOf(path!))).toMatchObject({ email: data.email, status: "VALID" });

    // Filling the form again gives a fresh link; switched off, it waits for approval again.
    expect((await joinWaitlist(data, ORIGIN)).path).toMatch(/^\/register\?access=/);
    await setAutoApprove(false);
    const other = form();
    expect((await joinWaitlist(other, ORIGIN)).path).toBeUndefined();
    expect((await db.waitlistEntry.findUniqueOrThrow({ where: { email: other.email } })).status).toBe("PENDING");
  });

  it("remembers where each sign-up came from (first visit wins)", async () => {
    const data = form({ email: newEmail(), source: "Google-Ads<script>" });
    await joinWaitlist(data, ORIGIN);
    await joinWaitlist({ ...data, source: "facebook" }, ORIGIN);
    const [entry] = (await listWaitlist()).filter((e) => e.email === data.email);
    expect(entry.source).toBe("google-adsscript");
  });

  it("approval emails a personal link that creates the account once, only for that email", async () => {
    const data = form({ device: "IPHONE" });
    await joinWaitlist(data, ORIGIN);
    const entry = await db.waitlistEntry.findUniqueOrThrow({ where: { email: data.email } });
    expect(entry.playEmail).toBeNull();
    sent = [];

    const { path, emailed } = await approveEntry(entry.id, ORIGIN);
    expect(emailed).toBe(true);
    expect(sent[0]).toMatchObject({ to: data.email, action: { url: `${ORIGIN}${path}` } });
    const token = tokenOf(path);
    expect(await getWaitlistAccess(token)).toMatchObject({ email: data.email, status: "VALID" });

    await expect(registerAccount({ name: "Other", email: newEmail(), password: "password123", acceptTerms: true, organizationName: "O", access: token })).rejects.toMatchObject({ code: "FORBIDDEN" });
    const { organizationId, userId } = await registerAccount({ name: data.name, email: data.email, password: "password123", acceptTerms: true, organizationName: "Νίκος Stays", access: token });
    expect(await db.organizationMember.findFirst({ where: { organizationId, userId, role: "OWNER" } })).not.toBeNull();
    expect(await db.waitlistEntry.findUniqueOrThrow({ where: { id: entry.id } })).toMatchObject({ status: "REGISTERED", userId });
    expect(await getWaitlistAccess(token)).toMatchObject({ status: "USED" });
    await expect(approveEntry(entry.id, ORIGIN)).rejects.toMatchObject({ code: "CONFLICT" });

    // The list shows what they did in the app.
    let row = (await listWaitlist()).find((e) => e.id === entry.id)!;
    expect(row.usage).toEqual({ userId, properties: 0, reservations: 0, lastSeenAt: null, lastSeenClient: null, lastMessageAt: null });
    await db.property.create({ data: { organizationId, name: "Σπίτι", city: "Χανιά", country: "Ελλάδα", basePrice: 80 } });
    await db.user.update({ where: { id: userId }, data: { lastSeenAt: new Date("2026-10-16T10:00:00Z"), lastSeenClient: "web" } });
    row = (await listWaitlist()).find((e) => e.id === entry.id)!;
    expect(row.usage).toMatchObject({ properties: 1, reservations: 0, lastSeenAt: "2026-10-16T10:00:00.000Z" });
    expect((await listWaitlist()).find((e) => e.status === "PENDING")?.usage ?? null).toBeNull();
  });

  it("links expire, a new link replaces the old one and rejection withdraws it", async () => {
    const data = form();
    await joinWaitlist(data, ORIGIN);
    const entry = await db.waitlistEntry.findUniqueOrThrow({ where: { email: data.email } });
    const past = new Date(Date.now() - 20 * 86_400_000);
    const old = tokenOf((await approveEntry(entry.id, ORIGIN, past)).path);
    expect(await getWaitlistAccess(old)).toMatchObject({ status: "EXPIRED" });
    await expect(registerAccount({ name: "N", email: data.email, password: "password123", acceptTerms: true, organizationName: "N", access: old })).rejects.toMatchObject({ code: "BAD_REQUEST" });

    const fresh = tokenOf((await approveEntry(entry.id, ORIGIN)).path);
    expect(await getWaitlistAccess(old)).toBeNull();
    expect(await getWaitlistAccess(fresh)).toMatchObject({ status: "VALID" });
    await rejectEntry(entry.id);
    expect(await getWaitlistAccess(fresh)).toBeNull();
  });

  it("notes when the sign-up page opens the link, and starts over with a new link", async () => {
    const data = form();
    await joinWaitlist(data, ORIGIN);
    const entry = await db.waitlistEntry.findUniqueOrThrow({ where: { email: data.email } });
    const token = tokenOf((await approveEntry(entry.id, ORIGIN)).path);
    const row = async () => (await listWaitlist()).find((e) => e.id === entry.id)!;
    expect(await row()).toMatchObject({ linkOpenedAt: null, linkOpenCount: 0 });

    // Only the sign-up page counts (registering checks the link too, without counting).
    await getWaitlistAccess(token);
    expect((await row()).linkOpenCount).toBe(0);
    const first = new Date("2026-10-14T08:00:00Z");
    await getWaitlistAccess(token, first, { recordOpen: true });
    await getWaitlistAccess(token, new Date("2026-10-14T09:00:00Z"), { recordOpen: true });
    expect(await row()).toMatchObject({ linkOpenedAt: first.toISOString(), linkOpenCount: 2 });

    const fresh = tokenOf((await approveEntry(entry.id, ORIGIN)).path);
    expect(await row()).toMatchObject({ linkOpenedAt: null, linkOpenCount: 0 });
    await getWaitlistAccess(token, new Date(), { recordOpen: true });
    expect((await row()).linkOpenCount).toBe(0);
    await getWaitlistAccess(fresh, new Date(), { recordOpen: true });
    expect((await row()).linkOpenCount).toBe(1);
  });

  it("exports a CSV that Excel opens safely, and deletes on request", async () => {
    const data = form({ name: "=HYPERLINK(\"x\")", message: "Γεια, σας" });
    await joinWaitlist(data, ORIGIN);
    const csv = await waitlistCsv();
    expect(csv.startsWith("﻿Ημερομηνία,Όνομα,Email")).toBe(true);
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
    expect(csv).toContain(`"Γεια, σας"`);
    expect(csv).toContain(`"Booking.com, Airbnb, Vrbo"`);
    const entry = await db.waitlistEntry.findUniqueOrThrow({ where: { email: data.email } });
    await deleteEntry(entry.id);
    expect(await db.waitlistEntry.findUnique({ where: { id: entry.id } })).toBeNull();
  });
});
