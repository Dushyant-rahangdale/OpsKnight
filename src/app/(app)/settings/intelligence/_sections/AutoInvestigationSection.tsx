import Link from 'next/link';
import { SettingsSection } from '@/components/settings/layout/SettingsSection';
import { LearnMore } from '@/components/settings/layout/LearnMore';
import EmptyState from '@/components/patterns/EmptyState';
import RelativeTime from '@/components/patterns/RelativeTime';
import {
  AutoInvestigationPolicyEditor,
  DiscoverBindingsButton,
} from '@/components/settings/AutoInvestigationForms';
import { logger } from '@/lib/logger';
import prisma from '@/lib/prisma';
import { POLICY_TEMPLATES } from '@/lib/intelligence/auto-investigation/contract';
import { getPolicy, listPolicies } from '@/lib/intelligence/auto-investigation/policy';
import { bindingCoverage } from '@/lib/intelligence/auto-investigation/bindings';
import { autoInvestigationWebhookSecret } from '@/lib/intelligence/auto-investigation/deliver';

const TEMPLATES = POLICY_TEMPLATES.map(template => ({
  id: template.id,
  label: template.label,
  description: template.description,
  json: JSON.stringify(template.definition, null, 2),
}));

const usd = (micros: number | null) =>
  micros === null ? '—' : `$${(micros / 1_000_000).toFixed(micros < 10_000 ? 4 : 2)}`;

async function load() {
  try {
    const since = new Date(Date.now() - 86_400_000);
    const [workspace, policies, decisions, coverage, today] = await Promise.all([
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
    return { workspace, teams, services, names, decisions, coverage, today };
  } catch (error) {
    logger.warn('[Squire] Auto-investigation settings could not load', {
      error: error instanceof Error ? error.name : 'error',
    });
    return null;
  }
}

/** Squire auto-investigation on the Assistant page. The caller checked `intelligence.read`. */
export default async function AutoInvestigationSection({ canManage }: { canManage: boolean }) {
  const data = await load();
  const secret = canManage ? autoInvestigationWebhookSecret() : null;
  return (
    <SettingsSection
      id="auto-investigation"
      title="Auto-investigation"
      description="Which incidents Squire looks into on its own, how deeply, at what cost and where it posts. Off by default."
    >
      <LearnMore className="pt-3">
        Rules are evaluated in the intelligence lane after paging, never before it. Evidence comes
        from telemetry bound to each service with fixed, vetted queries (no model involved); a model
        only summarises or investigates when a rule says so and its budget allows. Service and team
        rules win over these workspace rules. Use Shadow to see what would run, and Simulate to
        replay past incidents, before turning a policy on.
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
          <AutoInvestigationPolicyEditor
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

          <div className="space-y-2">
            <h3 className="text-sm font-medium">Team and service policies</h3>
            {data.teams.length + data.services.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                None yet. A service’s own policy is set on its Squire page (Services &amp; changes →
                Per-service policies).
              </p>
            ) : (
              <ul className="divide-y divide-border text-sm">
                {[...data.teams, ...data.services].map(policy => {
                  const [kind, id] = policy.scopeKey.split(':');
                  const name =
                    (kind === 'TEAM' ? data.names[0] : data.names[1]).find(row => row.id === id)
                      ?.name ?? id;
                  return (
                    <li key={policy.scopeKey} className="flex flex-wrap justify-between gap-2 py-2">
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

          <div className="space-y-2">
            <h3 className="text-sm font-medium">Telemetry coverage</h3>
            <p className="text-sm text-muted-foreground">
              {data.coverage.covered} of {data.coverage.services} services have telemetry bound.
              {data.coverage.suggestions
                ? ` ${data.coverage.suggestions} suggestion${data.coverage.suggestions === 1 ? '' : 's'} wait for review.`
                : ''}{' '}
              Without a binding, Squire can still read the connection an alert’s source implies,
              using the service the alert names.
            </p>
            {data.coverage.uncovered.length > 0 && (
              <p className="text-xs text-muted-foreground">
                Not bound:{' '}
                {data.coverage.uncovered.map((service, index) => (
                  <span key={service.id}>
                    {index > 0 ? ', ' : ''}
                    <Link
                      href={`/settings/intelligence/services/${encodeURIComponent(service.id)}/squire`}
                      className="underline underline-offset-4"
                    >
                      {service.name}
                    </Link>
                  </span>
                ))}
                {data.coverage.services - data.coverage.covered > data.coverage.uncovered.length
                  ? ' …'
                  : ''}
              </p>
            )}
            {canManage && <DiscoverBindingsButton />}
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
              <code className="mt-1 block break-all rounded-md bg-muted p-2 text-xs">{secret}</code>
            </details>
          )}

          <div className="space-y-2">
            <h3 className="text-sm font-medium">Recent decisions</h3>
            <p className="text-xs text-muted-foreground">
              Last 24 hours: {data.today._count._all} run{data.today._count._all === 1 ? '' : 's'},{' '}
              {usd(data.today._sum.costMicros ?? 0)} of model spend.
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
        </div>
      )}
    </SettingsSection>
  );
}
