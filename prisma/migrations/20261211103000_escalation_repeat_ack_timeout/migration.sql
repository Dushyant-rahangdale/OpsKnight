-- Escalation policy repeat and acknowledgement timeout. Additive, defaulted or nullable only.
ALTER TABLE "EscalationPolicy" ADD COLUMN "repeatCount" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Incident" ADD COLUMN "escalationRepeat" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Service" ADD COLUMN "ackTimeoutMinutes" INTEGER;
