-- CreateTable
CREATE TABLE "AutoInvestigationPolicy" (
    "id" TEXT NOT NULL,
    "scopeKey" TEXT NOT NULL,
    "mode" TEXT NOT NULL DEFAULT 'OFF',
    "inheritParent" BOOLEAN NOT NULL DEFAULT true,
    "definition" JSONB NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AutoInvestigationPolicy_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AutoInvestigationDecision" (
    "id" TEXT NOT NULL,
    "incidentId" TEXT NOT NULL,
    "policyId" TEXT,
    "policyRevision" INTEGER,
    "scopeKey" TEXT,
    "ruleId" TEXT,
    "mode" TEXT NOT NULL,
    "trigger" TEXT NOT NULL,
    "depth" TEXT NOT NULL,
    "ranDepth" TEXT,
    "urgency" TEXT NOT NULL,
    "priority" TEXT,
    "facts" JSONB NOT NULL,
    "estimatedCostMicros" INTEGER NOT NULL DEFAULT 0,
    "costMicros" INTEGER,
    "outcome" TEXT NOT NULL,
    "linkedIncidentId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "AutoInvestigationDecision_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TelemetryBinding" (
    "id" TEXT NOT NULL,
    "serviceId" TEXT NOT NULL,
    "connectionId" TEXT NOT NULL,
    "environment" TEXT NOT NULL DEFAULT '',
    "selector" JSONB NOT NULL,
    "recipes" JSONB,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "source" TEXT NOT NULL DEFAULT 'MANUAL',
    "confidence" DOUBLE PRECISION,
    "reviewedById" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "lastUsedAt" TIMESTAMP(3),
    "lastStatus" TEXT,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TelemetryBinding_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "AutoInvestigationPolicy_scopeKey_key" ON "AutoInvestigationPolicy"("scopeKey");

-- CreateIndex
CREATE INDEX "AutoInvestigationPolicy_mode_idx" ON "AutoInvestigationPolicy"("mode");

-- CreateIndex
CREATE INDEX "idx_auto_inv_decision_incident" ON "AutoInvestigationDecision"("incidentId", "createdAt");

-- CreateIndex
CREATE INDEX "idx_auto_inv_decision_rule" ON "AutoInvestigationDecision"("ruleId", "createdAt");

-- CreateIndex
CREATE INDEX "idx_auto_inv_decision_retention" ON "AutoInvestigationDecision"("createdAt");

-- CreateIndex
CREATE INDEX "TelemetryBinding_connectionId_idx" ON "TelemetryBinding"("connectionId");

-- CreateIndex
CREATE UNIQUE INDEX "uq_telemetry_binding" ON "TelemetryBinding"("serviceId", "connectionId", "environment");

-- AddForeignKey
ALTER TABLE "AutoInvestigationDecision" ADD CONSTRAINT "AutoInvestigationDecision_incidentId_fkey" FOREIGN KEY ("incidentId") REFERENCES "Incident"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TelemetryBinding" ADD CONSTRAINT "TelemetryBinding_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "Service"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TelemetryBinding" ADD CONSTRAINT "TelemetryBinding_connectionId_fkey" FOREIGN KEY ("connectionId") REFERENCES "ObservabilityConnection"("id") ON DELETE CASCADE ON UPDATE CASCADE;

