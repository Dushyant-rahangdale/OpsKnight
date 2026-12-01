-- Scheduled dashboard delivery and revocable read-only dashboard links.

CREATE TYPE "ReportScheduleCadence" AS ENUM ('DAILY', 'WEEKLY', 'MONTHLY');

CREATE TABLE "ReportSchedule" (
    "id" TEXT NOT NULL,
    "dashboardId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "cadence" "ReportScheduleCadence" NOT NULL DEFAULT 'WEEKLY',
    "hour" INTEGER NOT NULL DEFAULT 8,
    "weekday" INTEGER NOT NULL DEFAULT 1,
    "dayOfMonth" INTEGER NOT NULL DEFAULT 1,
    "timeZone" TEXT NOT NULL DEFAULT 'UTC',
    "filters" TEXT NOT NULL DEFAULT '',
    "recipientUserIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "chatChannel" TEXT,
    "chatTargetEncrypted" TEXT,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "nextRunAt" TIMESTAMP(3) NOT NULL,
    "lastRunAt" TIMESTAMP(3),
    "lastStatus" TEXT,
    "lastError" TEXT,
    "pendingRunAt" TIMESTAMP(3),
    "failedAttempts" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ReportSchedule_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "DashboardShareLink" (
    "id" TEXT NOT NULL,
    "dashboardId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "hint" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "lastViewedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DashboardShareLink_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ReportSchedule_enabled_nextRunAt_idx" ON "ReportSchedule"("enabled", "nextRunAt");
CREATE INDEX "ReportSchedule_dashboardId_idx" ON "ReportSchedule"("dashboardId");
CREATE INDEX "ReportSchedule_ownerId_idx" ON "ReportSchedule"("ownerId");
CREATE UNIQUE INDEX "DashboardShareLink_tokenHash_key" ON "DashboardShareLink"("tokenHash");
CREATE INDEX "DashboardShareLink_dashboardId_idx" ON "DashboardShareLink"("dashboardId");

ALTER TABLE "ReportSchedule" ADD CONSTRAINT "ReportSchedule_dashboardId_fkey" FOREIGN KEY ("dashboardId") REFERENCES "Dashboard"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ReportSchedule" ADD CONSTRAINT "ReportSchedule_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "DashboardShareLink" ADD CONSTRAINT "DashboardShareLink_dashboardId_fkey" FOREIGN KEY ("dashboardId") REFERENCES "Dashboard"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "DashboardShareLink" ADD CONSTRAINT "DashboardShareLink_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
