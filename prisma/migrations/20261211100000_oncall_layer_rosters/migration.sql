-- CreateTable
CREATE TABLE "OnCallLayerRoster" (
    "id" TEXT NOT NULL,
    "layerId" TEXT NOT NULL,
    "effectiveFrom" TIMESTAMP(3) NOT NULL,
    "startPosition" INTEGER NOT NULL,
    "baseIndex" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OnCallLayerRoster_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OnCallLayerRosterMember" (
    "id" TEXT NOT NULL,
    "rosterId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,

    CONSTRAINT "OnCallLayerRosterMember_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "OnCallLayerRoster_layerId_effectiveFrom_idx" ON "OnCallLayerRoster"("layerId", "effectiveFrom");

-- CreateIndex
CREATE INDEX "OnCallLayerRosterMember_userId_idx" ON "OnCallLayerRosterMember"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "OnCallLayerRosterMember_rosterId_position_key" ON "OnCallLayerRosterMember"("rosterId", "position");
-- AddForeignKey
ALTER TABLE "OnCallLayerRoster" ADD CONSTRAINT "OnCallLayerRoster_layerId_fkey" FOREIGN KEY ("layerId") REFERENCES "OnCallLayer"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OnCallLayerRosterMember" ADD CONSTRAINT "OnCallLayerRosterMember_rosterId_fkey" FOREIGN KEY ("rosterId") REFERENCES "OnCallLayerRoster"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OnCallLayerRosterMember" ADD CONSTRAINT "OnCallLayerRosterMember_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Backfill: every existing layer gets one roster from its start with today's members, which
-- reproduces the current rotation exactly; later changes add rosters instead of re-mapping.
INSERT INTO "OnCallLayerRoster" ("id", "layerId", "effectiveFrom", "startPosition", "baseIndex")
SELECT 'roster_' || l."id", l."id", l."start", 0, 0 FROM "OnCallLayer" l;

INSERT INTO "OnCallLayerRosterMember" ("id", "rosterId", "userId", "position")
SELECT 'rostermember_' || u."id", 'roster_' || u."layerId", u."userId",
  (ROW_NUMBER() OVER (PARTITION BY u."layerId" ORDER BY u."position", u."id") - 1)::int
FROM "OnCallLayerUser" u;
