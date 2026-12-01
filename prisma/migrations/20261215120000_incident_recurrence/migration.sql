-- Recurrence links between incidents on the same alert, and the per-service auto-reopen window (minutes, NULL = off).
ALTER TYPE "IncidentRelationshipType" ADD VALUE 'RECURRENCE';
ALTER TABLE "Service" ADD COLUMN "autoReopenWindowMinutes" INTEGER;
