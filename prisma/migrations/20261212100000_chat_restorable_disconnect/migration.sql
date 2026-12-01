ALTER TABLE "SlackIntegration" ADD COLUMN IF NOT EXISTS "disconnectedAt" TIMESTAMP(3);
ALTER TABLE "SlackIntegration" ADD COLUMN IF NOT EXISTS "restoreServiceIds" TEXT[] DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "MicrosoftTeamsConfig" ADD COLUMN IF NOT EXISTS "disconnectedAt" TIMESTAMP(3);
ALTER TABLE "MicrosoftTeamsConfig" ADD COLUMN IF NOT EXISTS "restoreState" JSONB;
