ALTER TABLE "CalendarFeed" ADD COLUMN "syncLeaseUntil" TIMESTAMP(3);
CREATE INDEX "CalendarFeed_lastSyncedAt_idx" ON "CalendarFeed"("lastSyncedAt");
