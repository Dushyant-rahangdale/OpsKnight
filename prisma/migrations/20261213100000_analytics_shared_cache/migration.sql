CREATE TABLE IF NOT EXISTS "AnalyticsCacheEntry" (
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "generation" TEXT NOT NULL,
    "computedAt" TIMESTAMP(3) NOT NULL,
    "staleUntil" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "AnalyticsCacheEntry_pkey" PRIMARY KEY ("key")
);

CREATE INDEX IF NOT EXISTS "AnalyticsCacheEntry_staleUntil_idx" ON "AnalyticsCacheEntry"("staleUntil");
