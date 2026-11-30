-- Shift swap / cover requests: additive only.
CREATE TYPE "OnCallCoverRequestStatus" AS ENUM ('REQUESTED', 'ACCEPTED', 'DECLINED', 'CANCELLED', 'EXPIRED');

CREATE TABLE "OnCallCoverRequest" (
    "id" TEXT NOT NULL,
    "scheduleId" TEXT NOT NULL,
    "requesterId" TEXT NOT NULL,
    "targetUserId" TEXT,
    "start" TIMESTAMP(3) NOT NULL,
    "end" TIMESTAMP(3) NOT NULL,
    "note" TEXT,
    "status" "OnCallCoverRequestStatus" NOT NULL DEFAULT 'REQUESTED',
    "acceptedById" TEXT,
    "overrideId" TEXT,
    "respondedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OnCallCoverRequest_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "OnCallCoverRequest_overrideId_key" ON "OnCallCoverRequest"("overrideId");
CREATE INDEX "OnCallCoverRequest_scheduleId_status_start_idx" ON "OnCallCoverRequest"("scheduleId", "status", "start");
CREATE INDEX "OnCallCoverRequest_requesterId_status_idx" ON "OnCallCoverRequest"("requesterId", "status");
CREATE INDEX "OnCallCoverRequest_targetUserId_status_idx" ON "OnCallCoverRequest"("targetUserId", "status");
CREATE INDEX "OnCallCoverRequest_status_start_idx" ON "OnCallCoverRequest"("status", "start");

ALTER TABLE "OnCallCoverRequest" ADD CONSTRAINT "OnCallCoverRequest_scheduleId_fkey" FOREIGN KEY ("scheduleId") REFERENCES "OnCallSchedule"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "OnCallCoverRequest" ADD CONSTRAINT "OnCallCoverRequest_requesterId_fkey" FOREIGN KEY ("requesterId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "OnCallCoverRequest" ADD CONSTRAINT "OnCallCoverRequest_targetUserId_fkey" FOREIGN KEY ("targetUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "OnCallCoverRequest" ADD CONSTRAINT "OnCallCoverRequest_acceptedById_fkey" FOREIGN KEY ("acceptedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "OnCallCoverRequest" ADD CONSTRAINT "OnCallCoverRequest_overrideId_fkey" FOREIGN KEY ("overrideId") REFERENCES "OnCallOverride"("id") ON DELETE SET NULL ON UPDATE CASCADE;
