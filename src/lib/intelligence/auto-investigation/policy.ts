import 'server-only';
import type { Prisma } from '@prisma/client';
import prisma from '@/lib/prisma';
import { logAudit } from '@/lib/audit';
import { AppError } from '@/lib/errors';
import { parseOrThrow, type IntelligenceActor } from '../settings/service';
import {
  parseDefinition,
  policyInputSchema,
  POLICY_MODES,
  type AutoInvestigationDefinition,
  type PolicyMode,
} from './contract';
import { scopeChain, type PolicyLink } from './evaluate';

type Client = Prisma.TransactionClient | typeof prisma;

/** Shadow decisions this recent prove a policy before it may go ON. */

/** At most this many scopes carry a policy (one per service and team, plus the workspace). */
export const MAX_POLICIES = 2_000;

export interface AutoInvestigationPolicyView extends PolicyLink {
  id: string;
  updatedAt: Date;
  updatedById: string | null;
}

const SELECT = {
  id: true,
  scopeKey: true,
  mode: true,
  inheritParent: true,
  definition: true,
  revision: true,
  updatedAt: true,
  updatedById: true,
} as const;

type Row = {
  id: string;
  scopeKey: string;
  mode: string;
  inheritParent: boolean;
  definition: unknown;
  revision: number;
  updatedAt: Date;
  updatedById: string | null;
};

/** A stored definition that no longer parses (a future or hand-edited row) is treated as OFF, never guessed. */
function view(row: Row): AutoInvestigationPolicyView {
  let definition: AutoInvestigationDefinition;
  let mode = (POLICY_MODES as readonly string[]).includes(row.mode)
    ? (row.mode as PolicyMode)
    : 'OFF';
  try {
    definition = parseDefinition(row.definition);
  } catch {
    definition = parseDefinition({});
    mode = 'OFF';
  }
  return { ...row, mode, definition };
}

export async function getPolicy(
  scopeKey: string,
  client: Client = prisma
): Promise<AutoInvestigationPolicyView | null> {
  const row = await client.autoInvestigationPolicy.findUnique({
    where: { scopeKey },
    select: SELECT,
  });
  return row ? view(row) : null;
}

export async function listPolicies(
  client: Client = prisma
): Promise<AutoInvestigationPolicyView[]> {
  const rows = await client.autoInvestigationPolicy.findMany({
    select: SELECT,
    orderBy: { scopeKey: 'asc' },
    take: MAX_POLICIES,
  });
  return rows.map(view);
}

/** The policies that govern one incident, most specific scope first (missing scopes are left out). */
export async function policyChain(
  serviceId: string,
  teamId: string | null,
  client: Client = prisma
): Promise<AutoInvestigationPolicyView[]> {
  const keys = scopeChain(serviceId, teamId);
  const rows = await client.autoInvestigationPolicy.findMany({
    where: { scopeKey: { in: keys } },
    select: SELECT,
  });
  const byKey = new Map(rows.map(row => [row.scopeKey, view(row)]));
  return keys.flatMap(key => byKey.get(key) ?? []);
}

let configuredCache: { at: number; value: boolean } | null = null;
const CONFIGURED_TTL_MS = 15_000;

/** Whether any scope has auto-investigation in SHADOW or ON. Cached briefly: it gates a per-incident enqueue. */
export async function autoInvestigationConfigured(client: Client = prisma): Promise<boolean> {
  const now = Date.now();
  if (configuredCache && now - configuredCache.at < CONFIGURED_TTL_MS) return configuredCache.value;
  const row = await client.autoInvestigationPolicy.findFirst({
    where: { mode: { in: ['SHADOW', 'ON'] } },
    select: { id: true },
  });
  configuredCache = { at: now, value: Boolean(row) };
  return configuredCache.value;
}

/** Tests and saves: forget the cached answer. */
export function resetAutoInvestigationCache(): void {
  configuredCache = null;
}

/**
 * Services among `serviceIds` whose incidents an ON policy may govern (the service's own, its team's or the
 * workspace's). The old per-service switch steps aside for them, so an incident is never investigated twice.
 */
export async function servicesGovernedByPolicy(
  services: ReadonlyArray<{ serviceId: string; teamId: string | null }>,
  client: Client = prisma
): Promise<Set<string>> {
  if (services.length === 0) return new Set();
  const on = await client.autoInvestigationPolicy.findMany({
    where: { mode: 'ON' },
    select: { scopeKey: true },
    take: MAX_POLICIES,
  });
  const keys = new Set(on.map(row => row.scopeKey));
  if (keys.size === 0) return new Set();
  return new Set(
    services
      .filter(({ serviceId, teamId }) => scopeChain(serviceId, teamId).some(key => keys.has(key)))
      .map(({ serviceId }) => serviceId)
  );
}

const auditSource = (actor: IntelligenceActor) => ({
  source: actor.source,
  details: actor.source === 'API' ? { apiClientId: actor.apiClientId } : undefined,
});

const plain = (policy: AutoInvestigationPolicyView | null) =>
  policy
    ? {
        scopeKey: policy.scopeKey,
        mode: policy.mode,
        inheritParent: policy.inheritParent,
        revision: policy.revision,
        definition: policy.definition as unknown as Prisma.InputJsonValue,
      }
    : undefined;

async function assertScopeExists(tx: Prisma.TransactionClient, scopeKey: string): Promise<void> {
  const [kind, id] = scopeKey.split(':');
  const exists =
    kind === 'WORKSPACE'
      ? true
      : kind === 'TEAM'
        ? Boolean(await tx.team.findUnique({ where: { id }, select: { id: true } }))
        : Boolean(await tx.service.findUnique({ where: { id }, select: { id: true } }));
  if (!exists)
    throw new AppError({
      code: 'VALIDATION_FAILED',
      fields: [{ field: 'scopeKey', code: 'not_found', message: 'Team or service not found' }],
    });
}

/**
 * Caller must authorize INTELLIGENCE_MANAGE. Creates or replaces one scope's policy with a revision
 * compare-and-set (0 = must not exist yet) and audits the old and new policy in the same transaction.
 */
export async function savePolicy(
  input: unknown,
  actor: IntelligenceActor
): Promise<AutoInvestigationPolicyView> {
  const value = parseOrThrow(policyInputSchema, input);
  // Extraction and the storm cap are workspace-wide settings; elsewhere they would silently do nothing.
  if (value.scopeKey !== 'WORKSPACE' && value.definition.extraction.length > 0)
    throw new AppError({
      code: 'VALIDATION_FAILED',
      fields: [
        {
          field: 'definition.extraction',
          code: 'workspace_only',
          message: 'Extraction rules are set on the workspace policy',
        },
      ],
    });
  const saved = await prisma.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`auto-investigation:${value.scopeKey}`}, 0))`;
    await assertScopeExists(tx, value.scopeKey);
    const previous = await getPolicy(value.scopeKey, tx);
    if ((previous?.revision ?? 0) !== value.expectedRevision)
      throw new AppError({ code: 'PRECONDITION_FAILED' });
    if (!previous && (await tx.autoInvestigationPolicy.count()) >= MAX_POLICIES)
      throw new AppError({
        code: 'VALIDATION_FAILED',
        fields: [{ field: 'scopeKey', code: 'too_many', message: 'Too many policies' }],
      });
    const data = {
      mode: value.mode,
      inheritParent: value.inheritParent,
      definition: value.definition as unknown as Prisma.InputJsonValue,
      updatedById: actor.actorId,
    };
    const row = previous
      ? await tx.autoInvestigationPolicy.update({
          where: { scopeKey: value.scopeKey },
          data: { ...data, revision: { increment: 1 } },
          select: SELECT,
        })
      : await tx.autoInvestigationPolicy.create({
          data: { ...data, scopeKey: value.scopeKey },
          select: SELECT,
        });
    const next = view(row);
    await tx.autoInvestigationPolicyVersion.create({
      data: {
        scopeKey: next.scopeKey,
        revision: next.revision,
        mode: next.mode,
        inheritParent: next.inheritParent,
        definition: next.definition as unknown as Prisma.InputJsonValue,
        createdById: actor.actorId,
      },
    });
    await logAudit(
      {
        action: 'intelligence.auto_investigation.policy.updated',
        entityType: 'SYSTEM_CONFIG',
        entityId: 'auto-investigation',
        actorId: actor.actorId,
        ...auditSource(actor),
        oldValue: plain(previous),
        newValue: plain(next),
      },
      tx
    );
    return next;
  });
  resetAutoInvestigationCache();
  return saved;
}

/** Caller must authorize INTELLIGENCE_MANAGE. Removes one scope's policy (its parent then applies). */
export async function deletePolicy(
  scopeKey: string,
  expectedRevision: number,
  actor: IntelligenceActor
): Promise<boolean> {
  const deleted = await prisma.$transaction(async tx => {
    const previous = await getPolicy(scopeKey, tx);
    if (!previous) return false;
    if (previous.revision !== expectedRevision) throw new AppError({ code: 'PRECONDITION_FAILED' });
    await tx.autoInvestigationPolicy.delete({ where: { scopeKey } });
    await logAudit(
      {
        action: 'intelligence.auto_investigation.policy.deleted',
        entityType: 'SYSTEM_CONFIG',
        entityId: 'auto-investigation',
        actorId: actor.actorId,
        ...auditSource(actor),
        oldValue: plain(previous),
      },
      tx
    );
    return true;
  });
  resetAutoInvestigationCache();
  return deleted;
}

export interface PolicyVersionView {
  revision: number;
  mode: string;
  inheritParent: boolean;
  rules: number;
  createdAt: Date;
  createdById: string | null;
  definition: AutoInvestigationDefinition;
}

/** The saved revisions of one scope's policy, newest first. */
export async function listPolicyVersions(
  scopeKey: string,
  take = 20
): Promise<PolicyVersionView[]> {
  const rows = await prisma.autoInvestigationPolicyVersion.findMany({
    where: { scopeKey },
    orderBy: { revision: 'desc' },
    take: Math.min(Math.max(take, 1), 100),
  });
  return rows.map(row => {
    let definition: AutoInvestigationDefinition;
    try {
      definition = parseDefinition(row.definition);
    } catch {
      definition = parseDefinition({});
    }
    return {
      revision: row.revision,
      mode: row.mode,
      inheritParent: row.inheritParent,
      rules: definition.rules.length,
      createdAt: row.createdAt,
      createdById: row.createdById,
      definition,
    };
  });
}

/**
 * Caller must authorize INTELLIGENCE_MANAGE. Restores an earlier revision as a new one (history is never
 * rewritten), under the same compare-and-set and audit as any save. The promotion gate does not apply: the
 * restored rules already ran.
 */
export async function rollbackPolicy(
  scopeKey: string,
  revision: number,
  expectedRevision: number,
  actor: IntelligenceActor
): Promise<AutoInvestigationPolicyView> {
  const version = await prisma.autoInvestigationPolicyVersion.findUnique({
    where: { scopeKey_revision: { scopeKey, revision } },
  });
  if (!version) throw new AppError({ code: 'RESOURCE_NOT_FOUND' });
  return savePolicy(
    {
      scopeKey,
      mode: version.mode,
      inheritParent: version.inheritParent,
      definition: version.definition,
      expectedRevision,
      skipShadowCheck: true,
    },
    actor
  );
}

/**
 * Services still on the old per-service switch ("Investigate high-urgency incidents automatically"), which
 * the settings page no longer offers.
 */
export async function countLegacyInvestigationSwitches(client: Client = prisma): Promise<number> {
  return client.squireServicePolicy.count({ where: { investigationEnabled: true } });
}

/**
 * Turns the old per-service switch off everywhere, once the workspace setting covers every incident (so no
 * service loses an investigation). Audited with the services it changed.
 */
export async function retireLegacyInvestigationSwitches(actor: IntelligenceActor): Promise<number> {
  return prisma.$transaction(async tx => {
    const rows = await tx.squireServicePolicy.findMany({
      where: { investigationEnabled: true },
      select: { serviceId: true },
      take: 1_000,
    });
    if (!rows.length) return 0;
    const serviceIds = rows.map(row => row.serviceId);
    await tx.squireServicePolicy.updateMany({
      where: { serviceId: { in: serviceIds } },
      data: { investigationEnabled: false, revision: { increment: 1 } },
    });
    await logAudit(
      {
        action: 'intelligence.auto_investigation.legacy_switch.retired',
        entityType: 'SYSTEM_CONFIG',
        entityId: 'auto-investigation',
        actorId: actor.actorId,
        ...auditSource(actor),
        oldValue: { investigationEnabled: true, serviceIds },
        newValue: { investigationEnabled: false, serviceIds },
      },
      tx
    );
    return serviceIds.length;
  });
}
