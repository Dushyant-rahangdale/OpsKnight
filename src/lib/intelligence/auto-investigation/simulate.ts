import 'server-only';
import { z } from 'zod/v4';
import prisma from '@/lib/prisma';
import { parseOrThrow } from '../settings/service';
import {
  AUTO_INVESTIGATION_LIMITS,
  definitionSchema,
  estimatedTokens,
  parseDefinition,
  POLICY_MODES,
  SCOPE_PATTERN,
  usesModel,
  type Depth,
} from './contract';
import { scopeChain, selectRule, type PolicyLink } from './evaluate';
import { buildFacts, type IncidentForFacts } from './facts';
import { listPolicies } from './policy';

export const simulationInputSchema = z
  .object({
    scopeKey: z.string().regex(SCOPE_PATTERN),
    mode: z.enum(POLICY_MODES),
    inheritParent: z.boolean().default(true),
    definition: definitionSchema,
    days: z.number().int().min(1).max(AUTO_INVESTIGATION_LIMITS.simulateMaxDays).default(7),
  })
  .strict();

export interface SimulationResult {
  days: number;
  incidents: number;
  truncated: boolean;
  /** Per rule of the simulated scope, in order, plus rules inherited from parent scopes. */
  rules: Array<{
    scopeKey: string;
    ruleId: string;
    label: string;
    depth: Depth;
    matched: number;
    estimatedUsd: number;
  }>;
  byDepth: Record<Depth, number>;
  unmatched: number;
  /** Incidents the candidate scope does not govern (another service or team). */
  outOfScope: number;
  estimatedUsd: number;
  microsPerToken: number;
}

/**
 * Replays the incidents opened in the last `days` through a candidate policy (unsaved) together with the
 * policies already saved for the other scopes. Read-only, bounded (2,000 incidents, the first alert of each),
 * and money is estimated from the recent average price per token. Every incident is treated as just opened.
 */
export async function simulatePolicy(input: unknown, now = new Date()): Promise<SimulationResult> {
  const value = parseOrThrow(simulationInputSchema, input);
  const candidate: PolicyLink = {
    id: null,
    scopeKey: value.scopeKey,
    mode: value.mode,
    inheritParent: value.inheritParent,
    revision: 0,
    definition: value.definition,
  };
  const saved = new Map(
    (await listPolicies())
      .filter(policy => policy.scopeKey !== value.scopeKey)
      .map(policy => [policy.scopeKey, policy as PolicyLink])
  );
  saved.set(candidate.scopeKey, candidate);
  const since = new Date(now.getTime() - value.days * 86_400_000);
  const rows = await prisma.incident.findMany({
    where: { createdAt: { gte: since } },
    orderBy: { createdAt: 'desc' },
    take: AUTO_INVESTIGATION_LIMITS.simulateMaxIncidents + 1,
    select: {
      id: true,
      title: true,
      status: true,
      urgency: true,
      priority: true,
      serviceId: true,
      teamId: true,
      visibility: true,
      maintenanceWindowId: true,
      createdAt: true,
      resolvedAt: true,
      service: { select: { teamId: true } },
      alerts: {
        orderBy: { createdAt: 'asc' },
        take: 1,
        select: { severity: true, labels: true, payload: true },
      },
    },
  });
  const truncated = rows.length > AUTO_INVESTIGATION_LIMITS.simulateMaxIncidents;
  const incidents = rows.slice(0, AUTO_INVESTIGATION_LIMITS.simulateMaxIncidents);
  const ids = incidents.map(row => row.id);
  const children = new Set(
    (
      await prisma.incidentRelationship.findMany({
        where: { sourceIncidentId: { in: ids }, type: 'PARENT_CHILD', decision: 'ACCEPTED' },
        select: { sourceIncidentId: true },
      })
    ).map(row => row.sourceIncidentId)
  );
  const days = await prisma.aiUsageDay.findMany({
    orderBy: { day: 'desc' },
    take: 7,
    select: { inputTokens: true, outputTokens: true, costMicros: true },
  });
  const tokens = days.reduce((sum, day) => sum + day.inputTokens + day.outputTokens, 0);
  const cost = days.reduce((sum, day) => sum + Number(day.costMicros ?? 0), 0);
  const microsPerToken =
    tokens >= 10_000 && cost > 0 ? cost / tokens : AUTO_INVESTIGATION_LIMITS.fallbackMicrosPerToken;
  const extraction = parseDefinition(
    (value.scopeKey === 'WORKSPACE' ? value.definition : saved.get('WORKSPACE')?.definition) ?? {}
  ).extraction;

  const counts = new Map<
    string,
    { scopeKey: string; ruleId: string; label: string; depth: Depth; matched: number }
  >();
  for (const rule of value.definition.rules)
    counts.set(`${value.scopeKey}\u0000${rule.id}`, {
      scopeKey: value.scopeKey,
      ruleId: rule.id,
      label: rule.label,
      depth: rule.action.depth,
      matched: 0,
    });
  const byDepth: Record<Depth, number> = {
    NONE: 0,
    EVIDENCE: 0,
    SUMMARY: 0,
    INVESTIGATE: 0,
    ESCALATING: 0,
  };
  let unmatched = 0;
  let outOfScope = 0;
  let estimatedMicros = 0;
  for (const row of incidents) {
    const teamId = row.teamId ?? row.service.teamId;
    const keys = scopeChain(row.serviceId, teamId);
    if (!keys.includes(value.scopeKey)) {
      outOfScope += 1;
      continue;
    }
    const incident: IncidentForFacts = {
      ...row,
      teamId,
      storm: children.has(row.id) ? 'CHILD' : 'NONE',
    };
    const facts = buildFacts(incident, 'CREATED', extraction);
    const chain = keys.flatMap(key => saved.get(key) ?? []);
    const selection = selectRule(chain, facts, row.createdAt);
    if (selection.kind === 'none' || selection.policy.mode === 'OFF') {
      unmatched += 1;
      continue;
    }
    const key = `${selection.policy.scopeKey}\u0000${selection.rule.id}`;
    const entry = counts.get(key) ?? {
      scopeKey: selection.policy.scopeKey,
      ruleId: selection.rule.id,
      label: selection.rule.label,
      depth: selection.rule.action.depth,
      matched: 0,
    };
    entry.matched += 1;
    counts.set(key, entry);
    byDepth[selection.rule.action.depth] += 1;
    if (usesModel(selection.rule.action.depth))
      estimatedMicros += estimatedTokens(selection.rule.action) * microsPerToken;
  }
  const usd = (micros: number) => Math.round(micros / 10_000) / 100;
  return {
    days: value.days,
    incidents: incidents.length,
    truncated,
    rules: [...counts.values()].map(entry => ({
      ...entry,
      estimatedUsd: usesModel(entry.depth)
        ? usd(
            entry.matched *
              estimatedTokens(
                value.definition.rules.find(rule => rule.id === entry.ruleId)?.action ?? {
                  depth: entry.depth,
                  budget: { onExhaustion: 'DOWNGRADE_TO_EVIDENCE' },
                }
              ) *
              microsPerToken
          )
        : 0,
    })),
    byDepth,
    unmatched,
    outOfScope,
    estimatedUsd: usd(estimatedMicros),
    microsPerToken,
  };
}
