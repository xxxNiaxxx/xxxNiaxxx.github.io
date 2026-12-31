ALTER TABLE "CalendarFeed" ADD COLUMN "urlIndex" TEXT;
ALTER TABLE "Property" ADD COLUMN "icalTokenHash" TEXT;
CREATE UNIQUE INDEX "Property_icalTokenHash_key" ON "Property"("icalTokenHash");
CREATE UNIQUE INDEX "CalendarFeed_propertyId_urlIndex_key" ON "CalendarFeed"("propertyId", "urlIndex");
DROP INDEX "CalendarFeed_propertyId_url_key";
