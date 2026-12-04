import 'server-only';
import { Prisma } from '@prisma/client';
import prisma from '@/lib/prisma';
import { observeOperationalHistogram } from '@/lib/metrics/operational/registry';
import { getAiSettings } from '../ai/settings';
import { proactiveAiActor } from '../memory/contract';
import {
  AUTO_INVESTIGATION_LIMITS,
  usesModel,
  type Depth,
  type RuleAction,
} from './contract';
import type { PolicyLink } from './evaluate';

type DbClient = Prisma.TransactionClient | typeof prisma;

const startOfUtcDay = (at: Date) =>
  new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()));
const startOfUtcMonth = (at: Date) => new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), 1));
const usd = (value: number) => Math.round(value * 1_000_000);

/** Micro-dollars per model token from the last week of recorded spend; a fixed estimate before any. */
export async function microsPerToken(): Promise<number> {
  const days = await prisma.aiUsageDay.findMany({
    orderBy: { day: 'desc' },
    take: 7,
    select: { inputTokens: true, outputTokens: true, costMicros: true },
  });
  const tokens = days.reduce((sum, day) => sum + day.inputTokens + day.outputTokens, 0);
  const cost = days.reduce((sum, day) => sum + Number(day.costMicros ?? 0), 0);
  return tokens >= 10_000 && cost > 0
    ? cost / tokens
    : AUTO_INVESTIGATION_LIMITS.fallbackMicrosPerToken;
}

/** What this incident's model calls cost since `since` (every proactive call runs as the incident's identity). */
export async function spentOnIncident(incidentId: string, since: Date): Promise<number> {
  const rows = await prisma.$queryRaw<Array<{ cost: bigint | null }>>(Prisma.sql`
    SELECT COALESCE(SUM("costMicros"), 0)::bigint AS cost FROM "AiTokenReservation"
    WHERE "actorId" = ${proactiveAiActor(incidentId)} AND "createdAt" >= ${since}`);
  return Number(rows[0]?.cost ?? 0);
}

/** What one rule has spent since `since`: recorded cost, or the estimate for runs still in flight. */
async function spentByRule(
  scopeKey: string,
  ruleId: string,
  since: Date,
  client: DbClient = prisma
): Promise<number> {
  const rows = await client.$queryRaw<Array<{ cost: bigint | null }>>(Prisma.sql`
    SELECT COALESCE(SUM(COALESCE("costMicros", "estimatedCostMicros")), 0)::bigint AS cost
    FROM "AutoInvestigationDecision"
    WHERE "scopeKey" = ${scopeKey} AND "ruleId" = ${ruleId} AND "mode" = 'ON'
      AND "ranDepth" IN ('SUMMARY', 'INVESTIGATE', 'ESCALATING') AND "createdAt" >= ${since}`);
  return Number(rows[0]?.cost ?? 0);
}

/**
 * What every model-backed run a policy governs has spent since `since`: the workspace counts all of them, a team
 * its services' incidents, a service its own.
 */
async function spentByScope(
  scopeKey: string,
  since: Date,
  client: DbClient = prisma
): Promise<number> {
  const [kind, id] = scopeKey.split(':');
  const scope =
    kind === 'TEAM'
      ? Prisma.sql`AND "teamId" = ${id}`
      : kind === 'SERVICE'
        ? Prisma.sql`AND "serviceId" = ${id}`
        : Prisma.empty;
  const rows = await client.$queryRaw<Array<{ cost: bigint | null }>>(Prisma.sql`
    SELECT COALESCE(SUM(COALESCE("costMicros", "estimatedCostMicros")), 0)::bigint AS cost
    FROM "AutoInvestigationDecision"
    WHERE "mode" = 'ON' AND "ranDepth" IN ('SUMMARY', 'INVESTIGATE', 'ESCALATING')
      AND "createdAt" >= ${since} ${scope}`);
  return Number(rows[0]?.cost ?? 0);
}

/**
 * Shared effective-rule lookup across the chain for reassessments and pending delivery retries: stops at any
 * OFF scope or non-inheriting link so disabled/uninherited rules never govern follow-ups.
 */
export function currentActiveRuleForScope(
  chain: readonly PolicyLink[],
  scopeKey: string | null | undefined,
  ruleId: string | null | undefined
): { policy: PolicyLink; rule: PolicyLink['definition']['rules'][number] } | null {
  if (!scopeKey || !ruleId) return null;
  for (const policy of chain) {
    if (policy.mode === 'OFF') return null;
    if (policy.scopeKey === scopeKey) {
      const rule = policy.definition.rules.find(row => row.id === ruleId && row.enabled);
      return policy.mode === 'ON' && rule ? { policy, rule } : null;
    }
    if (!policy.inheritParent) return null;
  }
  return null;
}

/**
 * Serializes capacity checks across workers for matching storm/scope/rule keys while keeping transactions
 * strictly limited to reservation checks and timing lock wait contention.
 */
export async function lockAdmissionScopes(
  tx: Prisma.TransactionClient,
  policyScopeKey: string,
  ruleId: string,
  chain: readonly PolicyLink[],
  kind: 'run' | 'reassess'
): Promise<void> {
  const keys = new Set<string>([
    'auto-investigate:storm',
    ...chain.map(scoped => `auto-investigate:scope:${scoped.scopeKey}`),
    `auto-investigate:rule:${policyScopeKey}:${ruleId}`,
  ]);
  const startedAt = performance.now();
  for (const key of [...keys].sort()) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
  }
  try {
    observeOperationalHistogram(
      'opsknight_auto_investigation_advisory_lock_wait_ms',
      performance.now() - startedAt,
      { kind }
    );
  } catch {
    // Metrics never break the lane.
  }
}

/**
 * Admission for a model-backed run: AI switches, the rule's money budget, every scoped money cap in the chain
 * and the workspace storm cap can only lower the depth (or skip when the rule asks for SKIP on exhaustion).
 */
export async function admitAutoRun(
  input: {
    policy: { scopeKey: string };
    ruleId: string;
    action: Pick<RuleAction, 'depth' | 'budget'>;
    chain: readonly PolicyLink[];
    estimate: number;
    now: Date;
    stormCap: { windowMinutes: number; maxRuns: number };
    aiGates?: { aiReady: boolean; investigateReady: boolean };
  },
  client: DbClient = prisma
): Promise<{ depth: Depth; downgrade: string | null } | 'BUDGET_SKIPPED'> {
  const { policy, ruleId, action, chain, estimate, now, stormCap } = input;
  let depth: Depth = action.depth;
  let downgrade: string | null = null;
  if (usesModel(depth)) {
    const gates =
      input.aiGates ??
      (await getAiSettings()
        .then(ai => ({
          aiReady: Boolean(ai?.enabled && ai.squireEnabled),
          investigateReady: Boolean(
            ai?.enabled && ai.squireEnabled && ai.squireInvestigationEnabled
          ),
        }))
        .catch(() => ({ aiReady: false, investigateReady: false })));
    if (!gates.aiReady) {
      depth = 'EVIDENCE';
      downgrade = 'AI_OFF';
    } else if ((depth === 'INVESTIGATE' || depth === 'ESCALATING') && !gates.investigateReady) {
      depth = 'SUMMARY';
      downgrade = 'INVESTIGATION_OFF';
    }
  }
  if (usesModel(depth)) {
    const [day, month] = await Promise.all([
      action.budget.dailyUsd !== undefined
        ? spentByRule(policy.scopeKey, ruleId, startOfUtcDay(now), client)
        : Promise.resolve(0),
      action.budget.monthlyUsd !== undefined
        ? spentByRule(policy.scopeKey, ruleId, startOfUtcMonth(now), client)
        : Promise.resolve(0),
    ]);
    const over =
      (action.budget.dailyUsd !== undefined && day + estimate > usd(action.budget.dailyUsd)) ||
      (action.budget.monthlyUsd !== undefined && month + estimate > usd(action.budget.monthlyUsd));
    if (over) {
      if (action.budget.onExhaustion === 'SKIP') {
        return 'BUDGET_SKIPPED';
      }
      depth = 'EVIDENCE';
      downgrade = 'BUDGET';
    }
  }
  for (const scoped of chain) {
    const cap = scoped.definition.budget;
    if (!usesModel(depth) || !cap || (cap.dailyUsd === undefined && cap.monthlyUsd === undefined))
      continue;
    const [day, month] = await Promise.all([
      cap.dailyUsd !== undefined ? spentByScope(scoped.scopeKey, startOfUtcDay(now), client) : 0,
      cap.monthlyUsd !== undefined ? spentByScope(scoped.scopeKey, startOfUtcMonth(now), client) : 0,
    ]);
    if (
      (cap.dailyUsd !== undefined && day + estimate > usd(cap.dailyUsd)) ||
      (cap.monthlyUsd !== undefined && month + estimate > usd(cap.monthlyUsd))
    ) {
      if (action.budget.onExhaustion === 'SKIP') {
        return 'BUDGET_SKIPPED';
      }
      depth = 'EVIDENCE';
      downgrade = `BUDGET_${scoped.scopeKey.split(':')[0]}`;
    }
  }
  if (usesModel(depth)) {
    const cap = stormCap;
    const recent = await client.autoInvestigationDecision.count({
      where: {
        mode: 'ON',
        ranDepth: { in: ['SUMMARY', 'INVESTIGATE', 'ESCALATING'] },
        createdAt: { gte: new Date(now.getTime() - cap.windowMinutes * 60_000) },
      },
    });
    if (recent >= cap.maxRuns) {
      depth = 'EVIDENCE';
      downgrade = 'STORM_CAP';
    }
  }
  return { depth, downgrade };
}
