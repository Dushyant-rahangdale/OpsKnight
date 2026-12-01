-- System Health history: one verdict per scheduler sample, pruned after 7 days.
CREATE TABLE IF NOT EXISTS "SystemHealthSample" (
    "id" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "overall" TEXT NOT NULL,
    "scorePercent" DOUBLE PRECISION NOT NULL,
    "failingCheckIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    CONSTRAINT "SystemHealthSample_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "SystemHealthSample_at_idx" ON "SystemHealthSample"("at");
