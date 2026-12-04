import Link from 'next/link';
import { SettingsSection } from '@/components/settings/layout/SettingsSection';
import { LearnMore } from '@/components/settings/layout/LearnMore';
import EmptyState from '@/components/patterns/EmptyState';
import RelativeTime from '@/components/patterns/RelativeTime';
import {
  AutoInvestigationPolicyEditor,
  AutoInvestigationQuickSetup,
  DiscoverBindingsButton,
  PolicyHistory,
} from '@/components/settings/AutoInvestigationForms';
import { logger } from '@/lib/logger';
import prisma from '@/lib/prisma';
import { POLICY_TEMPLATES, readQuickSetup } from '@/lib/intelligence/auto-investigation/contract';
import {
  countLegacyInvestigationSwitches,
  getPolicy,
  listPolicies,
  listPolicyVersions,
} from '@/lib/intelligence/auto-investigation/policy';
import { autoInvestigationQuality } from '@/lib/intelligence/auto-investigation/quality';
import {
  bindingCoverage,
  connectionKindLabel,
} from '@/lib/intelligence/auto-investigation/bindings';
import type { ObservabilityKind } from '@/lib/intelligence/connectors/contract';
import { autoInvestigationWebhookSecret } from '@/lib/intelligence/auto-investigation/deliver';

const TEMPLATES = POLICY_TEMPLATES.map(template => ({
  id: template.id,
  label: template.label,
  description: template.description,
  json: JSON.stringify(template.definition, null, 2),
}));

const usd = (micros: number | null) =>
  micros === null ? '—' : `$${(micros / 1_000_000).toFixed(micros < 10_000 ? 4 : 2)}`;

async function load(canManage: boolean) {
  try {
    const since = new Date(Date.now() - 86_400_000);
    const [
      workspace,
      policies,
      decisions,
      coverage,
      today,
      versions,
      quality,
      connections,
      legacySwitches,
      serviceOptions,
    ] = await Promise.all([
      getPolicy('WORKSPACE'),
      listPolicies(),
      prisma.autoInvestigationDecision.findMany({
        orderBy: { createdAt: 'desc' },
        take: 15,
        select: {
          id: true,
          incidentId: true,
          createdAt: true,
          mode: true,
          trigger: true,
          depth: true,
          ranDepth: true,
          outcome: true,
          ruleId: true,
          scopeKey: true,
          feedback: true,
          costMicros: true,
          estimatedCostMicros: true,
          incident: { select: { title: true } },
        },
      }),
      bindingCoverage(),
      prisma.autoInvestigationDecision.aggregate({
        where: { createdAt: { gte: since }, mode: 'ON' },
        _sum: { costMicros: true },
        _count: { _all: true },
      }),
      listPolicyVersions('WORKSPACE'),
      autoInvestigationQuality({ days: 30 }),
      prisma.observabilityConnection.findMany({
        orderBy: [{ enabled: 'desc' }, { name: 'asc' }],
        take: 30,
        select: { id: true, name: true, kind: true, enabled: true },
      }),
      countLegacyInvestigationSwitches(),
      // shortcut: first 500 by name (plus the picked ones, below); search a server list past that.
      // Only managers pick services; others never get the whole workspace's service names.
      canManage
        ? prisma.service.findMany({
            orderBy: { name: 'asc' },
            take: 500,
            select: { id: true, name: true },
          })
        : Promise.resolve([]),
    ]);
    const teams = policies.filter(policy => policy.scopeKey.startsWith('TEAM:'));
    const services = policies.filter(policy => policy.scopeKey.startsWith('SERVICE:'));
    const names = await Promise.all([
      prisma.team.findMany({
        where: { id: { in: teams.map(policy => policy.scopeKey.slice(5)) } },
        select: { id: true, name: true },
      }),
      prisma.service.findMany({
        where: { id: { in: services.map(policy => policy.scopeKey.slice(8)) } },
        select: { id: true, name: true },
      }),
    ]);
    const quick = readQuickSetup(workspace?.mode ?? null, workspace?.definition ?? null);
    const known = new Set(serviceOptions.map(service => service.id));
    const missing = canManage
      ? (quick?.services ?? []).filter(serviceId => !known.has(serviceId))
      : [];
    const picked = missing.length
      ? await prisma.service.findMany({
          where: { id: { in: missing } },
          select: { id: true, name: true },
        })
      : [];
    return {
      workspace,
      quick,
      teams,
      services,
      names,
      decisions,
      coverage,
      today,
      versions,
      quality,
      connections,
      legacySwitches,
      serviceOptions: [...serviceOptions, ...picked].sort((a, b) => a.name.localeCompare(b.name)),
    };
  } catch (error) {
    logger.warn('[Squire] Auto-investigation settings could not load', {
      error: error instanceof Error ? error.name : 'error',
    });
    return null;
  }
}

/** Squire auto-investigation on the Assistant page. The caller checked `intelligence.read`. */
export default async function AutoInvestigationSection({ canManage }: { canManage: boolean }) {
  const data = await load(canManage);
  const secret = canManage ? autoInvestigationWebhookSecret() : null;
  return (
    <SettingsSection
      id="auto-investigation"
      title="Auto-investigation"
      description="Squire checks every connected tool when an incident opens and writes a brief. Off by default."
    >
      <LearnMore className="pt-3">
        Runs after paging, never before it. Squire reads every connected tool for the incident’s
        service with fixed, vetted queries (no model involved), then writes a brief when AI is on.
        The brief is on the incident page and, if chosen, in Slack or Teams.
      </LearnMore>
      {data === null ? (
        <EmptyState
          size="sm"
          variant="simple"
          title="Auto-investigation unavailable"
          description="It could not be loaded. Refresh to try again."
        />
      ) : (
        <div className="space-y-6">
          {data.legacySwitches > 0 && (
            <p role="status" className="text-sm text-muted-foreground">
              {data.legacySwitches} service{data.legacySwitches === 1 ? '' : 's'} still use the old
              per-service switch for high-urgency incidents. Turning this on for every new incident
              replaces it and turns it off.
            </p>
          )}
          <AutoInvestigationQuickSetup
            value={data.quick}
            revision={data.workspace?.revision ?? 0}
            services={data.serviceOptions}
            customRules={Boolean(data.workspace?.definition.rules.length) && data.quick === null}
            canManage={canManage}
          />

          <div className="space-y-2">
            <h3 className="text-sm font-medium">Connected tools</h3>
            {data.connections.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                Nothing connected yet.{' '}
                <Link
                  href="/settings/intelligence/ai#connections"
                  className="underline underline-offset-4"
                >
                  Connect Datadog, Grafana, Sentry, GitHub and others
                </Link>{' '}
                once; Squire then checks all of them on every incident.
              </p>
            ) : (
              <>
                <ul className="flex flex-wrap gap-2 text-xs">
                  {data.connections.map(connection => (
                    <li
                      key={connection.id}
                      className={`rounded-full border px-2.5 py-1 ${
                        connection.enabled
                          ? 'border-border'
                          : 'border-dashed border-border text-muted-foreground'
                      }`}
                    >
                      {connection.name} ·{' '}
                      {connectionKindLabel(connection.kind as ObservabilityKind)}
                      {connection.enabled ? '' : ' · off'}
                    </li>
                  ))}
                </ul>
                <p className="text-xs text-muted-foreground">
                  Investigations read the triggering tool and service mappings first, then other
                  permitted tools within their limits. Use Test bindings now to verify each
                  capability.{' '}
                  {data.coverage.stale.length > 0
                    ? `${data.coverage.stale.length} name override${data.coverage.stale.length === 1 ? '' : 's'} need a look. `
                    : ''}
                  <Link
                    href="/settings/intelligence/ai#connections"
                    className="underline underline-offset-4"
                  >
                    Manage connections
                  </Link>
                </p>
              </>
            )}
            {canManage && <DiscoverBindingsButton />}
          </div>

          <div className="space-y-2">
            <h3 className="text-sm font-medium">Recent runs</h3>
            <p className="text-xs text-muted-foreground">
              Last 24 hours: {data.today._count._all} decision
              {data.today._count._all === 1 ? '' : 's'}, {usd(data.today._sum.costMicros ?? 0)} of
              model spend.
            </p>
            {data.decisions.length === 0 ? (
              <p className="text-sm text-muted-foreground">No decisions yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="text-muted-foreground">
                    <tr>
                      <th className="py-1 pr-3 font-medium">When</th>
                      <th className="py-1 pr-3 font-medium">Incident</th>
                      <th className="py-1 pr-3 font-medium">Rule</th>
                      <th className="py-1 pr-3 font-medium">Decision</th>
                      <th className="py-1 text-right font-medium">Cost</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.decisions.map(decision => (
                      <tr key={decision.id} className="border-t border-border align-top">
                        <td className="py-1 pr-3 whitespace-nowrap">
                          <RelativeTime date={decision.createdAt} />
                        </td>
                        <td className="py-1 pr-3">
                          <Link
                            href={`/incidents/${encodeURIComponent(decision.incidentId)}`}
                            className="underline underline-offset-4"
                          >
                            {decision.incident.title.slice(0, 60)}
                          </Link>
                        </td>
                        <td className="py-1 pr-3 text-muted-foreground">
                          {decision.ruleId ? `${decision.ruleId} (${decision.scopeKey})` : '—'}
                        </td>
                        <td className="py-1 pr-3">
                          {decision.mode} · {decision.trigger.toLowerCase().replace(/_/g, ' ')} ·{' '}
                          {decision.ranDepth ?? decision.depth} · {decision.outcome}
                          {decision.feedback
                            ? ` · rated ${decision.feedback === 'HELPFUL' ? 'helpful' : 'not helpful'}`
                            : ''}
                        </td>
                        <td className="py-1 text-right tabular-nums">
                          {decision.mode === 'SHADOW'
                            ? `~${usd(decision.estimatedCostMicros)}`
                            : usd(decision.costMicros)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
          <details className="rounded-lg border border-border p-4">
            <summary className="cursor-pointer text-sm font-medium">
              Advanced: rules as code, history, quality and per-team rules
            </summary>
            <div className="mt-4 space-y-6">
              <AutoInvestigationPolicyEditor
                key={`${data.workspace?.revision ?? 0}`}
                scopeKey="WORKSPACE"
                canManage={canManage}
                canInherit={false}
                templates={TEMPLATES}
                value={
                  data.workspace
                    ? {
                        mode: data.workspace.mode,
                        inheritParent: true,
                        definition: JSON.stringify(data.workspace.definition, null, 2),
                        revision: data.workspace.revision,
                      }
                    : null
                }
              />

              {data.workspace &&
                data.workspace.mode !== 'OFF' &&
                data.workspace.definition.rules.length === 0 && (
                  <p role="status" className="text-sm text-amber-600 dark:text-amber-400">
                    {data.workspace.mode === 'ON' ? 'On' : 'Shadow'} with no workspace rules:
                    incidents not matched by a service or team policy below are not investigated.
                    Add a rule or start from a template.
                  </p>
                )}

              {data.workspace && (
                <PolicyHistory
                  scopeKey="WORKSPACE"
                  currentRevision={data.workspace.revision}
                  canManage={canManage}
                  versions={data.versions.map(version => ({
                    revision: version.revision,
                    mode: version.mode,
                    rules: version.rules,
                    createdAt: version.createdAt.toISOString(),
                  }))}
                />
              )}

              <div className="space-y-2">
                <h3 className="text-sm font-medium">Quality, last {data.quality.days} days</h3>
                <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-4">
                  {[
                    ['Runs', String(data.quality.runs)],
                    ['With a model', String(data.quality.modelRuns)],
                    [
                      'Time to evidence (p50 / p95)',
                      data.quality.timeToEvidenceP50 === null
                        ? '—'
                        : `${Math.round(data.quality.timeToEvidenceP50 / 1000)} s / ${Math.round((data.quality.timeToEvidenceP95 ?? 0) / 1000)} s`,
                    ],
                    [
                      'Inconclusive',
                      data.quality.inconclusiveRate === null
                        ? '—'
                        : `${Math.round(data.quality.inconclusiveRate * 100)}%`,
                    ],
                    [
                      'Rated helpful',
                      data.quality.helpfulRate === null
                        ? '—'
                        : `${Math.round(data.quality.helpfulRate * 100)}% of ${data.quality.rated}`,
                    ],
                    ['Model spend', usd(data.quality.costMicros)],
                    [
                      'Prompt cache reads',
                      data.quality.cacheReadRatio === null
                        ? '—'
                        : `${Math.round(data.quality.cacheReadRatio * 100)}%`,
                    ],
                    ['Reused / linked', `${data.quality.reused} / ${data.quality.deduped}`],
                  ].map(([label, value]) => (
                    <div key={label}>
                      <dt className="text-xs text-muted-foreground">{label}</dt>
                      <dd className="tabular-nums">{value}</dd>
                    </div>
                  ))}
                </dl>
              </div>

              <div className="space-y-2">
                <h3 className="text-sm font-medium">Team and service policies</h3>
                {data.teams.length + data.services.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    None yet. A service’s own policy is set on its Squire page (Services &amp;
                    changes → Per-service policies).
                  </p>
                ) : (
                  <ul className="divide-y divide-border text-sm">
                    {[...data.teams, ...data.services].map(policy => {
                      const [kind, id] = policy.scopeKey.split(':');
                      const name =
                        (kind === 'TEAM' ? data.names[0] : data.names[1]).find(row => row.id === id)
                          ?.name ?? id;
                      return (
                        <li
                          key={policy.scopeKey}
                          className="flex flex-wrap justify-between gap-2 py-2"
                        >
                          <span>
                            {kind === 'TEAM' ? 'Team' : 'Service'}{' '}
                            {kind === 'SERVICE' ? (
                              <Link
                                href={`/settings/intelligence/services/${encodeURIComponent(id)}/squire`}
                                className="font-medium underline underline-offset-4"
                              >
                                {name}
                              </Link>
                            ) : (
                              <span className="font-medium">{name}</span>
                            )}
                          </span>
                          <span className="text-muted-foreground">
                            {policy.mode} · {policy.definition.rules.length} rule
                            {policy.definition.rules.length === 1 ? '' : 's'}
                            {policy.inheritParent ? ' · inherits' : ''}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>

              {secret && (
                <details className="text-sm">
                  <summary className="cursor-pointer text-muted-foreground">
                    Webhook signing secret
                  </summary>
                  <p className="mt-2 text-xs text-muted-foreground">
                    WEBHOOK deliveries carry{' '}
                    <code>X-OpsKnight-Signature: sha256=&lt;HMAC of the body&gt;</code> with this
                    secret. It changes when the encryption key is rotated.
                  </p>
                  <code className="mt-1 block break-all rounded-md bg-muted p-2 text-xs">
                    {secret}
                  </code>
                </details>
              )}
            </div>
          </details>
        </div>
      )}
    </SettingsSection>
  );
}
