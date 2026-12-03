import type { ReactNode } from 'react';
import Link from 'next/link';
import { ArrowRight, CheckCircle2, ChevronRight, Circle, Clock, ShieldCheck } from 'lucide-react';
import { SettingsSection } from '@/components/settings/layout/SettingsSection';
import StatusBadge from '@/components/incident/StatusBadge';
import { InlineNotice } from '@/components/ui/InlineNotice';
import { Button } from '@/components/ui/shadcn/button';
import { cn } from '@/lib/utils';

export type SetupStep = {
  id: string;
  label: string;
  description: string;
  done: boolean;
  href: string;
};

export type OverviewIncident = {
  id: string;
  title: string;
  status: string;
  urgency: string | null;
  openedLabel: string;
};

export type OverviewEscalationStep = {
  id: string;
  target: string;
  kind: string;
  delayMinutes: number;
};

export type ServiceOverviewProps = {
  serviceName: string;
  setup: SetupStep[];
  canManage: boolean;
  incidents: OverviewIncident[];
  activeIncidentCount: number;
  incidentsHref: string;
  policy: { href: string; name: string; steps: OverviewEscalationStep[] } | null;
  escalationHref: string;
  about: { label: string; value: string }[];
  /** The on-demand health brief; the page passes it only while AI helpers are on. */
  insight?: ReactNode;
  /** "Ask <assistant>" beside the brief, when the assistant is on for this viewer. */
  insightAction?: ReactNode;
  /** "Suggest a setup from similar services", shown under an unfinished checklist. */
  setupSuggest?: ReactNode;
};

/** The service at a glance: what is broken, who gets paged, and what is left to set up. */
export function ServiceOverview({
  serviceName,
  setup,
  canManage,
  incidents,
  activeIncidentCount,
  incidentsHref,
  policy,
  escalationHref,
  about,
  insight,
  insightAction,
  setupSuggest,
}: ServiceOverviewProps) {
  const doneCount = setup.filter(step => step.done).length;
  const setupComplete = doneCount === setup.length;

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
      <div className="order-2 min-w-0 space-y-6 lg:order-1">
        {insight && (
          <SettingsSection
            title="Health brief"
            description="How this service has done over the last 30 days, and what to fix first."
            action={insightAction}
          >
            <div className="py-4">{insight}</div>
          </SettingsSection>
        )}
        <SettingsSection
          title="Active incidents"
          description={
            activeIncidentCount > 0
              ? `${activeIncidentCount} open on ${serviceName}, newest first.`
              : `Nothing is open on ${serviceName}.`
          }
          action={
            <Button asChild variant="outline" size="sm" className="gap-1.5">
              <Link href={incidentsHref} scroll={false}>
                All incidents
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </Button>
          }
          contentClassName="px-0 md:px-0"
        >
          {incidents.length > 0 ? (
            <ul className="divide-y divide-border">
              {incidents.map(incident => (
                <li key={incident.id}>
                  <Link
                    href={`/incidents/${incident.id}`}
                    className="flex min-h-14 items-center gap-3 px-4 py-3 transition-colors hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:outline-hidden md:px-6"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-foreground">
                        {incident.title}
                      </p>
                      <p className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground">
                        <Clock className="h-3 w-3" aria-hidden="true" />
                        Opened {incident.openedLabel}
                        {incident.urgency && <span aria-hidden="true">·</span>}
                        {incident.urgency && (
                          <span>
                            {incident.urgency.charAt(0)}
                            {incident.urgency.slice(1).toLowerCase()} urgency
                          </span>
                        )}
                      </p>
                    </div>
                    <StatusBadge status={incident.status} size="xs" showDot />
                    <ChevronRight
                      className="h-4 w-4 shrink-0 text-muted-foreground"
                      aria-hidden="true"
                    />
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <div className="flex items-center gap-3 px-4 py-6 md:px-6">
              <ShieldCheck className="h-5 w-5 shrink-0 text-status-ok" aria-hidden="true" />
              <p className="text-sm text-muted-foreground">
                No active incidents. New ones show up here as soon as they open.
              </p>
            </div>
          )}
        </SettingsSection>

        <SettingsSection
          title="On-call & escalation"
          description="Who is paged first when an incident opens, and what happens if nobody responds."
          action={
            <Button asChild variant="outline" size="sm" className="gap-1.5">
              <Link href={policy ? policy.href : escalationHref} scroll={false}>
                {policy ? 'Open policy' : 'Set up'}
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </Button>
          }
          contentClassName="py-4"
        >
          {policy ? (
            <div className="space-y-3">
              <p className="text-sm font-medium text-foreground">{policy.name}</p>
              {policy.steps.length > 0 ? (
                <ol aria-label="Escalation steps" className="space-y-2">
                  {policy.steps.map((step, idx) => (
                    <li key={step.id} className="flex items-center gap-3">
                      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold text-primary">
                        {idx + 1}
                      </span>
                      <span className="min-w-0 flex-1 truncate text-sm text-foreground">
                        {step.target}
                        <span className="text-muted-foreground"> · {step.kind}</span>
                      </span>
                      <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                        {step.delayMinutes === 0 ? 'Immediately' : `after ${step.delayMinutes} min`}
                      </span>
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="text-sm text-muted-foreground">This policy has no steps yet.</p>
              )}
            </div>
          ) : (
            <InlineNotice tone="warning" title="Nobody is paged">
              {serviceName} has no escalation policy, so its incidents reach no one.
            </InlineNotice>
          )}
        </SettingsSection>
      </div>

      <div className={cn('min-w-0 space-y-6 lg:order-2', setupComplete ? 'order-3' : 'order-1')}>
        <SettingsSection
          title={setupComplete ? 'Setup complete' : 'Finish setting up'}
          description={
            setupComplete
              ? 'Everything a well-run service needs is in place.'
              : `${doneCount} of ${setup.length} done. Each step makes incidents reach the right people faster.`
          }
          contentClassName="px-0 md:px-0"
        >
          <div className="px-4 pt-4 md:px-6" aria-hidden="true">
            <div className="h-1.5 overflow-hidden rounded-full bg-muted">
              <div
                className="h-full rounded-full bg-status-ok transition-[width]"
                style={{ width: `${Math.round((doneCount / Math.max(setup.length, 1)) * 100)}%` }}
              />
            </div>
          </div>
          <ul className="py-2">
            {setup.map(step => (
              <li key={step.id}>
                <Link
                  href={step.href}
                  scroll={false}
                  className="group flex min-h-12 items-start gap-3 px-4 py-2.5 transition-colors hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:outline-hidden md:px-6"
                >
                  {step.done ? (
                    <CheckCircle2
                      className="mt-0.5 h-5 w-5 shrink-0 text-status-ok"
                      aria-hidden="true"
                    />
                  ) : (
                    <Circle
                      className="mt-0.5 h-5 w-5 shrink-0 text-muted-foreground/60"
                      aria-hidden="true"
                    />
                  )}
                  <span className="min-w-0 flex-1">
                    <span
                      className={cn(
                        'block text-sm font-medium',
                        step.done ? 'text-muted-foreground' : 'text-foreground'
                      )}
                    >
                      {step.label}
                      <span className="sr-only">{step.done ? ' (done)' : ' (to do)'}</span>
                    </span>
                    {!step.done && (
                      <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">
                        {step.description}
                      </span>
                    )}
                  </span>
                  {!step.done && canManage && (
                    <span className="mt-0.5 shrink-0 text-xs font-medium text-primary group-hover:underline">
                      Set up
                    </span>
                  )}
                </Link>
              </li>
            ))}
          </ul>
          {setupSuggest && !setupComplete && (
            <div className="border-t border-border px-4 py-4 md:px-6">{setupSuggest}</div>
          )}
        </SettingsSection>

        {about.length > 0 && (
          <SettingsSection title="About" contentClassName="py-4">
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-2.5 text-sm">
              {about.map(row => (
                <div key={row.label} className="contents">
                  <dt className="text-muted-foreground">{row.label}</dt>
                  <dd className="truncate text-right font-medium text-foreground">{row.value}</dd>
                </div>
              ))}
            </dl>
          </SettingsSection>
        )}
      </div>
    </div>
  );
}
