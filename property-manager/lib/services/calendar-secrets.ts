import { createHash } from "node:crypto";
import { db } from "@/lib/db";
import { calendarUrlIndex, currentKeyId, decryptField, encryptField, UNREADABLE } from "@/lib/crypto/fields";

// Export tokens are 144 random bits. The lookup must survive encryption-key rotation.
export const tokenHash = (token: string) => createHash("sha256").update(token).digest("hex");

export function protectedFeed(propertyId: string, url: string) {
  return { url: encryptField(url), urlIndex: calendarUrlIndex(propertyId, url) };
}

export function protectedExport(token: string) {
  return { icalToken: encryptField(token), icalTokenHash: tokenHash(token) };
}

// Conditional writes preserve concurrent revocations. Old rows remain readable during rollout.
export async function protectCalendarSecrets(batch = 200) {
  const prefix = `enc:v1:${currentKeyId()}:`;
  const feeds = await db.calendarFeed.findMany({
    where: { OR: [{ urlIndex: null }, { NOT: { url: { startsWith: prefix } } }] },
    select: { id: true, propertyId: true, url: true }, take: batch, orderBy: { id: "asc" },
  });
  const properties = await db.property.findMany({
    where: { icalToken: { not: null }, OR: [{ icalTokenHash: null }, { NOT: { icalToken: { startsWith: prefix } } }] },
    select: { id: true, icalToken: true }, take: batch, orderBy: { id: "asc" },
  });
  let updated = 0;
  let unreadable = 0;
  for (const feed of feeds) {
    const url = decryptField(feed.url);
    if (url === UNREADABLE) { unreadable++; continue; }
    updated += (await db.calendarFeed.updateMany({
      where: { id: feed.id, url: feed.url }, data: protectedFeed(feed.propertyId, url),
    })).count;
  }
  for (const property of properties) {
    const token = decryptField(property.icalToken);
    if (!token || token === UNREADABLE) { unreadable++; continue; }
    updated += (await db.property.updateMany({
      where: { id: property.id, icalToken: property.icalToken }, data: protectedExport(token),
    })).count;
  }
  return { updated, unreadable };
}
