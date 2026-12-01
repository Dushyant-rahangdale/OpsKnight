-- Per-service auto-resolve on inactivity (minutes); NULL keeps it off.
ALTER TABLE "Service" ADD COLUMN "autoResolveAfterMinutes" INTEGER;
