import Link from 'next/link';
import { IntelligenceGroupHeader } from '@/components/settings/layout/IntelligenceGroupHeader';
import { SettingsSection } from '@/components/settings/layout/SettingsSection';
import { toneClasses, type ToneKey } from '@/components/patterns/status-tone';
import { ViewOnlyNotice } from '@/components/settings/form-kit';
import { Button } from '@/components/ui/shadcn/button';
import prisma from '@/lib/prisma';
import { assertCapability } from '@/lib/rbac';
import { CAPABILITIES, hasCapability, type AppRole } from '@/lib/authorization';
import { requirePageAccess } from '@/lib/access/server';
import { getAiSettings, listAiProviders } from '@/lib/intelligence/ai/settings';
import { getDigestSettings } from '@/lib/intelligence/digest/service';
import { getSquireMemorySettings } from '@/lib/intelligence/memory/settings';
import { getIntelligenceSettings } from '@/lib/intelligence/settings/service';
import {
  aiFeatureGroups,
  countEnabledInvestigationServices,
  type AiFeatureState,
  type AiFeatureStatus,
} from '@/lib/intelligence/settings/ai-features';
import { cn } from '@/lib/utils';

export const dynamic = 'force-dynamic';

const STATUS: Record<AiFeatureStatus, { label: string; tone: ToneKey }> = {
  on: { label: 'On', tone: 'ok' },
  off: { label: 'Off', tone: 'neutral' },
  'needs-model': { label: 'Needs an AI model', tone: 'elevated' },
};

async function loadState(): Promise<AiFeatureState> {
  const [
    ai,
    providers,
    intelligence,
    digest,
    memory,
    services,
    briefing,
    nudge,
    draft,
    legacyInvestigationRows,
    autoPolicies,
  ] = await Promise.all([
    getAiSettings(),
    listAiProviders().catch(() => []),
    getIntelligenceSettings(),
    getDigestSettings().catch(() => null),
    getSquireMemorySettings().catch(() => null),
    prisma.service.findMany({ select: { id: true, teamId: true } }),
    prisma.squireServicePolicy.count({ where: { briefingEnabled: true } }),
    prisma.squireServicePolicy.count({ where: { nudgeAfterMinutes: { not: null } } }),
    prisma.squireServicePolicy.count({ where: { postmortemDraftEnabled: true } }),
    prisma.squireServicePolicy.findMany({
      where: { investigationEnabled: true },
      select: { serviceId: true },
    }),
    prisma.autoInvestigationPolicy
      .findMany({ select: { scopeKey: true, mode: true, inheritParent: true, definition: true } })
      .catch(() => []),
  ]);
  const total = services.length;
  const investigation = countEnabledInvestigationServices(
    services,
    autoPolicies,
    new Set(legacyInvestigationRows.map(row => row.serviceId))
  );
  return {
    ai: {
      enabled: ai.enabled,
      hasModel: providers.some(provider => provider.enabled),
      squireEnabled: ai.squireEnabled,
      historyEnabled: ai.squireHistoryEnabled,
      extendedActions: ai.squireExtendedActions ?? false,
      resultCache: ai.resultCacheEnabled ?? false,
      embeddings: ai.embeddingsEnabled,
      chatOps: ai.squireChatOpsEnabled ?? false,
      mcp: ai.squireMcpEnabled ?? false,
      mobile: ai.squireMobileEnabled ?? false,
    },
    intelligence: {
      handoffSummary: intelligence.handoffSummaryEnabled,
      pageContext: intelligence.pageContextEnabled,
      peopleInsights: intelligence.peopleInsightsEnabled,
      warRoomKickoff: intelligence.warRoomKickoffEnabled,
      warRoomCapture: intelligence.warRoomCaptureEnabled,
    },
    digestEnabled: digest?.enabled ?? false,
    knowledgeEnabled: memory?.knowledgeEnabled ?? false,
    services: { total, briefing, nudge, postmortemDraft: draft, investigation },
  };
}

/**
 * Every Squire and AI feature in one list: whether it is on, whether it needs an AI model, and the link to
 * where it is changed. Anyone with Intelligence access can read it; changing happens on the page each row
 * links to.
 */
export default async function AiFeaturesPage() {
  await requirePageAccess('/settings/intelligence/features');
  const user = await assertCapability(CAPABILITIES.INTELLIGENCE_READ);
  const canManage = hasCapability(user.role as AppRole, CAPABILITIES.INTELLIGENCE_MANAGE);
  const groups = aiFeatureGroups(await loadState());
  const needModel = groups.flatMap(group => group.rows).filter(row => row.status === 'needs-model');

  return (
    <div className="space-y-6">
      <IntelligenceGroupHeader group="assistant" title="AI features" visible={[]}>
        Every Squire and AI feature in one place: what is on, what needs an AI model, and where to
        change it.
      </IntelligenceGroupHeader>
      {!canManage && <ViewOnlyNotice what="these settings" />}
      {needModel.length > 0 && (
        <p role="note" className="rounded-md border border-border bg-muted p-3 text-sm">
          {needModel.length} {needModel.length === 1 ? 'feature is' : 'features are'} switched on
          but cannot write anything until an AI model is added.{' '}
          {canManage && (
            <Link className="font-medium underline" href="/settings/intelligence/setup">
              Add an AI model
            </Link>
          )}
        </p>
      )}
      {groups.map(group => (
        <SettingsSection key={group.id} id={group.id} title={group.title}>
          <ul className="divide-y divide-border" aria-label={group.title}>
            {group.rows.map(row => {
              const status = STATUS[row.status];
              return (
                <li
                  key={row.id}
                  className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0 space-y-1">
                    <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-foreground">
                      {row.title}
                      <span
                        className={cn(
                          'rounded-full px-2 py-0.5 text-xs font-medium',
                          toneClasses(status.tone).soft
                        )}
                      >
                        {status.label}
                      </span>
                      {row.detail && (
                        <span className="text-xs font-normal text-muted-foreground">
                          {row.detail}
                        </span>
                      )}
                    </p>
                    <p className="text-sm font-normal text-muted-foreground">{row.what}</p>
                  </div>
                  <Button asChild size="sm" variant="outline" className="h-11 shrink-0 sm:h-9">
                    <Link href={row.href}>{row.linkLabel}</Link>
                  </Button>
                </li>
              );
            })}
          </ul>
        </SettingsSection>
      ))}
    </div>
  );
}
