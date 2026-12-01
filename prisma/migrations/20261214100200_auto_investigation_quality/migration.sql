
-- AlterTable
ALTER TABLE "AutoInvestigationDecision" ADD COLUMN     "cacheReadTokens" INTEGER,
ADD COLUMN     "evidenceMs" INTEGER,
ADD COLUMN     "feedback" TEXT,
ADD COLUMN     "feedbackAt" TIMESTAMP(3),
ADD COLUMN     "feedbackById" TEXT,
ADD COLUMN     "inputTokens" INTEGER,
ADD COLUMN     "serviceId" TEXT,
ADD COLUMN     "teamId" TEXT;

-- CreateTable
CREATE TABLE "AutoInvestigationPolicyVersion" (
    "id" TEXT NOT NULL,
    "scopeKey" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "mode" TEXT NOT NULL,
    "inheritParent" BOOLEAN NOT NULL,
    "definition" JSONB NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AutoInvestigationPolicyVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TelemetryReadCache" (
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TelemetryReadCache_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE UNIQUE INDEX "uq_auto_inv_policy_version" ON "AutoInvestigationPolicyVersion"("scopeKey", "revision");

-- CreateIndex
CREATE INDEX "idx_telemetry_read_cache_expiry" ON "TelemetryReadCache"("expiresAt");

-- CreateIndex
CREATE INDEX "idx_auto_inv_decision_service" ON "AutoInvestigationDecision"("serviceId", "createdAt");

-- CreateIndex
CREATE INDEX "idx_auto_inv_decision_team" ON "AutoInvestigationDecision"("teamId", "createdAt");

