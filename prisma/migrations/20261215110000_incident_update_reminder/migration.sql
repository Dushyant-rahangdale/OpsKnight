-- Incident update reminders: per-service window (minutes, NULL = off) and the last reminder per incident.
ALTER TABLE "Service" ADD COLUMN "updateReminderMinutes" INTEGER;
ALTER TABLE "Incident" ADD COLUMN "updateReminderSentAt" TIMESTAMP(3);
