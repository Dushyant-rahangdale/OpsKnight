import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Bot, BookOpen } from 'lucide-react';
import { SettingsSection } from '@/components/settings/layout/SettingsSection';
import { SettingsPageHeader } from '@/components/settings/layout/SettingsPageHeader';
import IntelligenceSubNav from '@/components/settings/layout/IntelligenceSubNav';
import { LearnMore } from '@/components/settings/layout/LearnMore';
import EmptyState from '@/components/patterns/EmptyState';
import RelativeTime from '@/components/patterns/RelativeTime';
import {
  ProactivePolicyForm,
  ReconfirmFactButton,
  RemoveFactButton,
} from '@/components/settings/SquireMemoryForms';
import { assertCapability, getCurrentAuthorizationActor } from '@/lib/rbac';
import { CAPABILITIES, hasCapability, type AppRole } from '@/lib/authorization';
import { serviceReadWhere } from '@/lib/authorization-filters';
import prisma from '@/lib/prisma';
import { canCurateServiceKnowledge, listServiceFacts } from '@/lib/intelligence/memory/facts';
import {
  getSquireMemorySettings,
  getSquireServicePolicy,
} from '@/lib/intelligence/memory/settings';
import { requirePageAccess } from '@/lib/access/server';
import {
  AutoInvestigationPolicyEditor,
  PolicyHistory,
  TelemetryBindingForm,
  TestBindingsButton,
} from '@/components/settings/AutoInvestigationForms';
import { POLICY_TEMPLATES } from '@/lib/intelligence/auto-investigation/contract';
import { getPolicy, listPolicyVersions } from '@/lib/intelligence/auto-investigation/policy';
import { connectionKindLabel, listBindings } from '@/lib/intelligence/auto-investigation/bindings';
import type { ObservabilityKind } from '@/lib/intelligence/connectors/contract';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export default async function ServiceSquirePage({
  params,
}: {
  params: Promise<{ serviceId: string }>;
}) {
  await requirePageAccess('/settings/intelligence/services/[serviceId]/squire');
  const user = await assertCapability(CAPABILITIES.INTELLIGENCE_READ);
  const canManage = hasCapability(user.role as AppRole, CAPABILITIES.INTELLIGENCE_MANAGE);
  const { serviceId } = await params;
  const actor = await getCurrentAuthorizationActor();
  let readable;
  try {
    readable = serviceReadWhere(actor);
  } catch {
    notFound();
  }
  const service = await prisma.service.findFirst({
    where: { AND: [{ id: serviceId }, readable] },
    select: { id: true, name: true },
  });
  if (!service) notFound();
  const [policy, memory, facts, canCurate, autoPolicy, bindings, connections, versions] =
    await Promise.all([
      getSquireServicePolicy(service.id),
      getSquireMemorySettings(),
      listServiceFacts(actor, service.id),
      canCurateServiceKnowledge(actor, service.id),
      getPolicy(`SERVICE:${service.id}`),
      listBindings({ serviceId: service.id }),
      prisma.observabilityConnection.findMany({
        orderBy: { name: 'asc' },
        take: 50,
        select: { id: true, name: true, kind: true, enabled: true },
      }),
      listPolicyVersions(`SERVICE:${service.id}`),
    ]);
  const connectionOptions = connections.map(connection => ({
    id: connection.id,
    label: `${connection.name} (${connectionKindLabel(connection.kind as ObservabilityKind)})${connection.enabled ? '' : ' · disabled'}`,
  }));

  return (
    <div className="space-y-6">
      <SettingsPageHeader
        eyebrow="AIOps Intelligence"
        title={`Squire for ${service.name}`}
        description="Proactive help for this service’s incidents and what Squire remembers about it."
        icon={Bot}
        trail={[
          { label: 'Services & changes', href: '/settings/intelligence/services' },
          { label: service.name },
        ]}
      />
      <IntelligenceSubNav />
      <LearnMore label="How this works">
        Everything here is off until someone turns it on, runs in the intelligence lane after
        paging, and never changes an incident on its own.
      </LearnMore>

      <SettingsSection
        title="Proactive Squire"
        description="Applies only while intelligence is not off for this service."
      >
        <ProactivePolicyForm row={policy} canManage={canManage} />
      </SettingsSection>

      <SettingsSection
        title="Auto-investigation for this service"
        description="Rules here win over the team’s and the workspace’s. Leave empty to use those."
      >
        {autoPolicy ? null : (
          <p className="pt-3 text-sm text-muted-foreground">
            No service policy: the team and workspace rules apply.
          </p>
        )}
        <AutoInvestigationPolicyEditor
          scopeKey={`SERVICE:${service.id}`}
          canManage={canManage}
          canInherit
          templates={POLICY_TEMPLATES.map(template => ({
            id: template.id,
            label: template.label,
            description: template.description,
            json: JSON.stringify(template.definition, null, 2),
          }))}
          value={
            autoPolicy
              ? {
                  mode: autoPolicy.mode,
                  inheritParent: autoPolicy.inheritParent,
                  definition: JSON.stringify(autoPolicy.definition, null, 2),
                  revision: autoPolicy.revision,
                }
              : null
          }
        />
        {autoPolicy && (
          <PolicyHistory
            scopeKey={`SERVICE:${service.id}`}
            currentRevision={autoPolicy.revision}
            canManage={canManage}
            versions={versions.map(version => ({
              revision: version.revision,
              mode: version.mode,
              rules: version.rules,
              createdAt: version.createdAt.toISOString(),
            }))}
          />
        )}
      </SettingsSection>

      <SettingsSection
        title="Telemetry bindings"
        description="Where this service’s metrics, logs, traces and errors live, so evidence comes from the right place with vetted queries."
      >
        {bindings.length === 0 && (
          <p className="pt-3 text-sm text-muted-foreground">
            No bindings yet. Without one, Squire reads the connection an alert’s source implies,
            using the service name the alert carries.
          </p>
        )}
        <ul className="divide-y divide-border">
          {bindings.map(binding => (
            <li key={binding.id} className="space-y-1 pt-3">
              <p className="text-sm">
                <span className="font-medium">{binding.connectionName}</span>{' '}
                <span className="text-muted-foreground">
                  {binding.environment ? `· ${binding.environment} ` : '· any environment '}
                  {binding.source === 'DISCOVERED'
                    ? binding.reviewed
                      ? '· accepted suggestion'
                      : `· suggested (${Math.round((binding.confidence ?? 0) * 100)}% confidence)`
                    : ''}
                  {binding.enabled ? '' : ' · disabled'}
                </span>
              </p>
              <TelemetryBindingForm
                serviceId={service.id}
                connections={connectionOptions}
                canManage={canManage}
                value={{
                  id: binding.id,
                  connectionId: binding.connectionId,
                  environment: binding.environment,
                  service: binding.selector.service ?? '',
                  env: binding.selector.env ?? '',
                  matchers: binding.selector.matchers ?? '',
                  entity: binding.selector.entity ?? '',
                  recipes: binding.recipes ? JSON.stringify(binding.recipes) : '',
                  enabled: binding.enabled,
                  revision: binding.revision,
                  reviewed: binding.reviewed,
                }}
              />
            </li>
          ))}
        </ul>
        {canManage && connectionOptions.length > 0 && (
          <details className="py-3">
            <summary className="cursor-pointer text-sm font-medium">Add a binding</summary>
            <TelemetryBindingForm
              serviceId={service.id}
              connections={connectionOptions}
              canManage={canManage}
              value={null}
            />
          </details>
        )}
        {canManage && connectionOptions.length === 0 && (
          <p className="py-3 text-sm text-muted-foreground">
            Add an observability connection first (Assistant → Connections).
          </p>
        )}
        {canManage && (
          <div className="py-3">
            <TestBindingsButton serviceId={service.id} />
          </div>
        )}
      </SettingsSection>

      <SettingsSection
        title="Learned facts"
        description="Facts Squire proposed and a person confirmed. Squire cites them for 180 days after the last confirmation."
      >
        {!memory.knowledgeEnabled && (
          <p className="pt-4 text-sm text-muted-foreground">
            The knowledge index is off, so Squire does not use or propose facts.{' '}
            <Link
              href="/settings/intelligence/ai#knowledge-memory"
              className="font-medium text-foreground underline underline-offset-4"
            >
              Squire memory settings
            </Link>
          </p>
        )}
        {!facts || facts.length === 0 ? (
          <EmptyState
            size="sm"
            variant="simple"
            icon={<BookOpen aria-hidden="true" />}
            title="No learned facts yet"
            description="When Squire proposes a fact during an investigation and someone confirms it, it appears here."
          />
        ) : (
          <ul className="divide-y divide-border">
            {facts.map(fact => (
              <li key={fact.id} className="flex flex-wrap items-start justify-between gap-2 py-3">
                <div className="min-w-0 space-y-1">
                  <p className="whitespace-pre-wrap wrap-break-word text-sm">{fact.text}</p>
                  <p className="text-xs text-muted-foreground">
                    Confirmed <RelativeTime date={fact.confirmedAt} format="long" />
                    {fact.approvedBy ? ` by ${fact.approvedBy}` : ''}
                    {fact.stale &&
                      ' · Stale: Squire stops using it until someone confirms it again.'}
                  </p>
                </div>
                {canCurate && (
                  <div className="flex flex-wrap gap-2">
                    <ReconfirmFactButton serviceId={service.id} factId={fact.id} />
                    <RemoveFactButton serviceId={service.id} factId={fact.id} />
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </SettingsSection>
    </div>
  );
}
