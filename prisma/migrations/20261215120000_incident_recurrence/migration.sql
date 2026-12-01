-- The per-service auto-reopen window (minutes, NULL = off).
ALTER TABLE "Service" ADD COLUMN "autoReopenWindowMinutes" INTEGER;
