import 'server-only';
import { Prisma } from '@prisma/client';
import prisma from '@/lib/prisma';

export interface AutoInvestigationQuality {
  days: number;
  runs: number;
  modelRuns: number;
  /** Milliseconds from the incident opening to its evidence pack. */
  timeToEvidenceP50: number | null;
  timeToEvidenceP95: number | null;
  /** Share of model runs whose conclusion was inconclusive. */
  inconclusiveRate: number | null;
  /** Share of rated runs rated helpful, and how many were rated. */
  helpfulRate: number | null;
  rated: number;
  costMicros: number;
  /** Share of prompt tokens a provider cache served. */
  cacheReadRatio: number | null;
  reused: number;
  deduped: number;
}

/**
 * How well auto-investigation is doing over the last `days`, optionally for one scope: what the promotion from
 * Shadow to On and every later rule change is judged by.
 */
export async function autoInvestigationQuality(
  options: { days?: number; scopeKey?: string } = {},
  now = new Date()
): Promise<AutoInvestigationQuality> {
  const days = Math.min(Math.max(options.days ?? 30, 1), 90);
  const since = new Date(now.getTime() - days * 86_400_000);
  const scope = options.scopeKey ? Prisma.sql`AND "scopeKey" = ${options.scopeKey}` : Prisma.empty;
  const [row] = await prisma.$queryRaw<
    Array<{
      runs: bigint;
      model_runs: bigint;
      p50: number | null;
      p95: number | null;
      inconclusive: bigint;
      concluded: bigint;
      helpful: bigint;
      rated: bigint;
      cost: bigint | null;
      input: bigint | null;
      cache: bigint | null;
      reused: bigint;
      deduped: bigint;
    }>
  >(Prisma.sql`
    SELECT
      count(*) FILTER (WHERE "ranDepth" IS NOT NULL) AS runs,
      count(*) FILTER (WHERE "ranDepth" IN ('SUMMARY', 'INVESTIGATE', 'ESCALATING')) AS model_runs,
      percentile_cont(0.5) WITHIN GROUP (ORDER BY "evidenceMs") FILTER (WHERE "evidenceMs" IS NOT NULL) AS p50,
      percentile_cont(0.95) WITHIN GROUP (ORDER BY "evidenceMs") FILTER (WHERE "evidenceMs" IS NOT NULL) AS p95,
      count(*) FILTER (WHERE "facts"->'verdict'->>'inconclusive' = 'true') AS inconclusive,
      count(*) FILTER (WHERE "facts"->'verdict' IS NOT NULL) AS concluded,
      count(*) FILTER (WHERE "feedback" = 'HELPFUL') AS helpful,
      count(*) FILTER (WHERE "feedback" IS NOT NULL) AS rated,
      COALESCE(SUM("costMicros"), 0)::bigint AS cost,
      COALESCE(SUM("inputTokens"), 0)::bigint AS input,
      COALESCE(SUM("cacheReadTokens"), 0)::bigint AS cache,
      count(*) FILTER (WHERE "outcome" LIKE 'REUSED%') AS reused,
      count(*) FILTER (WHERE "outcome" = 'DEDUPED') AS deduped
    FROM "AutoInvestigationDecision"
    WHERE "mode" = 'ON' AND "createdAt" >= ${since} ${scope}`);
  const n = (value: bigint | null | undefined) => Number(value ?? 0);
  const ratio = (part: number, whole: number) =>
    whole > 0 ? Math.round((part / whole) * 1_000) / 1_000 : null;
  return {
    days,
    runs: n(row?.runs),
    modelRuns: n(row?.model_runs),
    timeToEvidenceP50: row?.p50 === null || row?.p50 === undefined ? null : Math.round(row.p50),
    timeToEvidenceP95: row?.p95 === null || row?.p95 === undefined ? null : Math.round(row.p95),
    inconclusiveRate: ratio(n(row?.inconclusive), n(row?.concluded)),
    helpfulRate: ratio(n(row?.helpful), n(row?.rated)),
    rated: n(row?.rated),
    costMicros: n(row?.cost),
    cacheReadRatio: ratio(n(row?.cache), n(row?.input)),
    reused: n(row?.reused),
    deduped: n(row?.deduped),
  };
}
