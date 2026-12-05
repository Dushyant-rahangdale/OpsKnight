import type { ReactNode } from 'react';
import Link from 'next/link';
import {
  ArrowUpRight,
  CheckCircle2,
  ChevronDown,
  Circle,
  Info,
  Settings,
  SlidersHorizontal,
  Target,
} from 'lucide-react';
import CopyButton from '@/components/service/CopyButton';
import { SettingsSection } from '@/components/settings/layout/SettingsSection';
import { toneClasses } from '@/components/patterns/status-tone';
import { Badge } from '@/components/ui/shadcn/badge';
import { Button } from '@/components/ui/shadcn/button';
import { cn } from '@/lib/utils';
import type { OverviewObjective, OverviewServiceMeta, SetupStep } from './types';

type OverviewSidebarProps = {
  serviceName: string;
  canManage: boolean;
  setup: SetupStep[];
  setupSuggest?: ReactNode;
  objectives?: {
    items: OverviewObjective[];
    manageHref: string;
  };
  about: { label: string; value: string }[];
  serviceMeta?: OverviewServiceMeta;
};

function healthBadgeVariant(tone: OverviewObjective['healthTone']) {
  switch (tone) {
    case 'ok':
      return 'success' as const;
    case 'elevated':
      return 'warning' as const;
    case 'critical':
      return 'danger' as const;
    case 'neutral':
    default:
      return 'secondary' as const;
  }
}

function objectiveMeterColor(tone: OverviewObjective['healthTone']): string {
  switch (tone) {
    case 'ok':
      return 'bg-emerald-500';
    case 'elevated':
      return 'bg-amber-500';
    case 'critical':
      return 'bg-rose-500';
    case 'neutral':
    default:
      return 'bg-muted-foreground/40';
  }
}

function SetupStepRow({
  step,
  canManage,
  showDescription = true,
}: {
  step: SetupStep;
  canManage: boolean;
  showDescription?: boolean;
}) {
  return (
    <div className="flex items-start justify-between gap-2.5 py-2.5">
      <div className="flex min-w-0 items-start gap-2.5">
        {step.done ? (
          <CheckCircle2
            className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400"
            aria-hidden="true"
          />
        ) : (
          <Circle className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground/60" aria-hidden="true" />
        )}
        <div className="min-w-0">
          <p
            className={cn(
              'text-sm font-medium leading-5',
              step.done ? 'text-muted-foreground' : 'text-foreground'
            )}
          >
            {step.label}
          </p>
          {showDescription && !step.done && (
            <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
              {step.description}
            </p>
          )}
        </div>
      </div>
      {!step.done && canManage && (
        <Button asChild variant="outline" size="sm" className="h-7 shrink-0 px-2.5 text-xs">
          <Link href={step.href} scroll={false}>
            Set up
          </Link>
        </Button>
      )}
    </div>
  );
}

/** Right rail containing service readiness checklist, SLO tracking, and ownership metadata. */
export function OverviewSidebar({
  serviceName,
  canManage,
  setup,
  setupSuggest,
  objectives,
  about,
  serviceMeta,
}: OverviewSidebarProps) {
  const doneCount = setup.filter(step => step.done).length;
  const totalCount = setup.length;
  const setupPct = totalCount > 0 ? Math.round((doneCount / totalCount) * 100) : 100;
  const setupComplete = doneCount === totalCount;
  const pendingSteps = setup.filter(step => !step.done);
  const completedSteps = setup.filter(step => step.done);

  return (
    <div className="min-w-0 space-y-6">
      <SettingsSection
        title={setupComplete ? 'Readiness checks' : 'Finish setting up'}
        description={
          setupComplete
            ? `${doneCount} of ${totalCount} checks verified.`
            : `${pendingSteps.length} remaining for full alert coverage.`
        }
        icon={<SlidersHorizontal className="h-4 w-4" />}
        badge={
          <Badge
            variant={setupComplete ? 'success' : 'secondary'}
            size="xs"
            className="tabular-nums"
          >
            {setupPct}% ready
          </Badge>
        }
        footer={setupSuggest}
        contentClassName="py-3"
      >
        {setupComplete ? (
          <div className="space-y-2">
            <div className="flex items-center gap-2 rounded-lg border border-emerald-500/20 bg-emerald-500/[0.06] px-3 py-2 text-xs font-medium text-emerald-800 dark:text-emerald-300">
              <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>All {totalCount} operational checks are configured.</span>
            </div>
            <details className="group">
              <summary className="flex cursor-pointer list-none items-center justify-between rounded-md px-1 py-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground">
                <span>View completed checks ({completedSteps.length})</span>
                <ChevronDown
                  className="h-3.5 w-3.5 transition-transform group-open:rotate-180"
                  aria-hidden="true"
                />
              </summary>
              <div className="mt-1 divide-y divide-border/70 border-t border-border/70">
                {completedSteps.map(step => (
                  <SetupStepRow
                    key={step.id}
                    step={step}
                    canManage={canManage}
                    showDescription={false}
                  />
                ))}
              </div>
            </details>
          </div>
        ) : (
          <div className="space-y-2.5">
            <div className="h-1.5 overflow-hidden rounded-full bg-muted">
              <div
                className={cn(
                  'h-full rounded-full transition-all',
                  setupPct >= 80 ? toneClasses('ok').solid : 'bg-primary'
                )}
                style={{ width: `${Math.max(4, setupPct)}%` }}
              />
            </div>

            <div className="divide-y divide-border/80">
              {pendingSteps.map(step => (
                <SetupStepRow key={step.id} step={step} canManage={canManage} />
              ))}
            </div>

            {completedSteps.length > 0 && (
              <details className="group border-t border-border/80 pt-2">
                <summary className="flex cursor-pointer list-none items-center justify-between rounded-md px-1 py-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground">
                  <span className="inline-flex items-center gap-1.5">
                    <CheckCircle2
                      className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400"
                      aria-hidden="true"
                    />
                    {completedSteps.length} {completedSteps.length === 1 ? 'check' : 'checks'} done
                  </span>
                  <ChevronDown
                    className="h-3.5 w-3.5 transition-transform group-open:rotate-180"
                    aria-hidden="true"
                  />
                </summary>
                <div className="mt-1 divide-y divide-border/70 border-t border-border/70">
                  {completedSteps.map(step => (
                    <SetupStepRow
                      key={step.id}
                      step={step}
                      canManage={canManage}
                      showDescription={false}
                    />
                  ))}
                </div>
              </details>
            )}
          </div>
        )}
      </SettingsSection>

      {objectives && (
        <SettingsSection
          title="Service objectives"
          description="SLOs and error budget posture."
          icon={<Target className="h-4 w-4" />}
          badge={
            objectives.items.length > 0 ? (
              <Badge variant="secondary" size="xs" className="tabular-nums">
                {objectives.items.length} active
              </Badge>
            ) : undefined
          }
          action={
            <Button asChild variant="outline" size="sm" className="gap-1.5">
              <Link href={objectives.manageHref}>
                <span>Manage</span>
              </Link>
            </Button>
          }
          contentClassName={objectives.items.length > 0 ? 'divide-y divide-border/80 py-1' : 'py-4'}
        >
          {objectives.items.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border/80 bg-muted/20 px-3.5 py-4 text-center">
              <p className="text-sm font-medium text-foreground">No SLOs defined</p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Add uptime, latency, or MTTR targets to track reliability for {serviceName}.
              </p>
            </div>
          ) : (
            objectives.items.map(obj => (
              <div key={obj.id} className="space-y-2 py-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-foreground">{obj.name}</p>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      Target {obj.targetLabel} · {obj.windowLabel}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    <Badge variant={healthBadgeVariant(obj.healthTone)} size="xs">
                      {obj.healthLabel}
                    </Badge>
                    {obj.currentLabel && (
                      <span className="text-xs font-semibold tabular-nums text-foreground">
                        {obj.currentLabel}
                      </span>
                    )}
                  </div>
                </div>

                {typeof obj.budgetRemainingPct === 'number' && (
                  <div className="space-y-1">
                    <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                      <div
                        className={cn(
                          'h-full rounded-full transition-all',
                          objectiveMeterColor(obj.healthTone)
                        )}
                        style={{ width: `${Math.max(4, obj.budgetRemainingPct)}%` }}
                      />
                    </div>
                    <p className="text-[11px] tabular-nums text-muted-foreground">
                      {obj.budgetRemainingPct}% error budget remaining
                    </p>
                  </div>
                )}
              </div>
            ))
          )}
        </SettingsSection>
      )}

      <SettingsSection
        title="Service details"
        description="Ownership, SLA targets, and metadata."
        icon={<Info className="h-4 w-4" />}
        action={
          serviceMeta && canManage ? (
            <Button asChild variant="outline" size="sm" className="gap-1.5">
              <Link href={serviceMeta.settingsHref} scroll={false}>
                <Settings className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Edit</span>
              </Link>
            </Button>
          ) : undefined
        }
        contentClassName="py-1"
      >
        <dl className="divide-y divide-border/80 text-sm">
          {serviceMeta && (
            <>
              <div className="flex items-center justify-between gap-3 py-2.5">
                <dt className="shrink-0 text-xs font-medium text-muted-foreground">Service ID</dt>
                <dd className="flex min-w-0 items-center gap-1.5">
                  <code className="max-w-[140px] truncate rounded border border-border/80 bg-muted/50 px-1.5 py-0.5 font-mono text-[11px] text-foreground">
                    {serviceMeta.serviceId}
                  </code>
                  <CopyButton
                    text={serviceMeta.serviceId}
                    label="Copy service ID"
                    className="shrink-0"
                  />
                </dd>
              </div>
              {serviceMeta.team && (
                <div className="flex items-center justify-between gap-3 py-2.5">
                  <dt className="shrink-0 text-xs font-medium text-muted-foreground">Owner team</dt>
                  <dd className="min-w-0">
                    <Link
                      href={`/teams/${serviceMeta.team.id}`}
                      className="inline-flex max-w-full items-center gap-1 truncate font-medium text-foreground transition-colors hover:text-primary"
                    >
                      <span className="truncate">{serviceMeta.team.name}</span>
                      <ArrowUpRight
                        className="h-3.5 w-3.5 shrink-0 text-muted-foreground"
                        aria-hidden="true"
                      />
                    </Link>
                  </dd>
                </div>
              )}
              <div className="flex items-center justify-between gap-3 py-2.5">
                <dt className="shrink-0 text-xs font-medium text-muted-foreground">Visibility</dt>
                <dd className="truncate text-right text-xs font-medium text-foreground">
                  {serviceMeta.visibilityLabel}
                </dd>
              </div>
            </>
          )}
          {about
            .filter(row => !(serviceMeta?.team && row.label === 'Team'))
            .map(row => (
              <div key={row.label} className="flex items-center justify-between gap-3 py-2.5">
                <dt className="shrink-0 text-xs font-medium text-muted-foreground">{row.label}</dt>
                <dd className="truncate text-right text-sm font-medium text-foreground">
                  {row.value}
                </dd>
              </div>
            ))}
        </dl>
      </SettingsSection>
    </div>
  );
}
