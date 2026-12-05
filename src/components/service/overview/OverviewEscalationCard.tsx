import Link from 'next/link';
import { ArrowRight, BellRing, CalendarClock, SlidersHorizontal, User, Users } from 'lucide-react';
import UserAvatar from '@/components/UserAvatar';
import { SettingsSection } from '@/components/settings/layout/SettingsSection';
import { InlineNotice } from '@/components/ui/InlineNotice';
import { Badge } from '@/components/ui/shadcn/badge';
import { Button } from '@/components/ui/shadcn/button';
import { cn } from '@/lib/utils';
import type { OverviewEscalationStep, OverviewResponder } from './types';

type OverviewEscalationCardProps = {
  serviceName: string;
  canManage: boolean;
  escalationHref: string;
  policy: {
    href: string;
    name: string;
    steps: OverviewEscalationStep[];
    liveResponders?: OverviewResponder[];
  } | null;
};

function stepKindMeta(kind: string) {
  switch (kind) {
    case 'person':
      return { Icon: User, label: 'Person' };
    case 'team':
      return { Icon: Users, label: 'Team' };
    case 'on-call schedule':
      return { Icon: CalendarClock, label: 'Schedule' };
    default:
      return { Icon: BellRing, label: kind };
  }
}

/** On-call roster and connected escalation step chain. */
export function OverviewEscalationCard({
  serviceName,
  canManage,
  escalationHref,
  policy,
}: OverviewEscalationCardProps) {
  const responders = policy?.liveResponders ?? [];

  return (
    <SettingsSection
      title="On-call & escalation"
      description="Live primary responders and step-by-step paging sequence."
      icon={<BellRing className="h-4 w-4" />}
      badge={
        policy ? (
          <Badge variant="secondary" size="xs" className="tabular-nums">
            {policy.steps.length} {policy.steps.length === 1 ? 'step' : 'steps'}
          </Badge>
        ) : (
          <Badge variant="warning" size="xs">
            Unconfigured
          </Badge>
        )
      }
      action={
        policy ? (
          <Button asChild variant="outline" size="sm" className="gap-1.5">
            <Link href={policy.href} scroll={false}>
              <span>Open policy</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </Button>
        ) : canManage ? (
          <Button asChild size="sm" className="gap-1.5">
            <Link href={escalationHref} scroll={false}>
              <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Attach policy</span>
            </Link>
          </Button>
        ) : undefined
      }
      contentClassName="py-4"
    >
      {policy ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/80 bg-muted/30 px-3.5 py-2.5">
            <div className="min-w-0">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                Active policy
              </span>
              <Link
                href={policy.href}
                className="block truncate text-sm font-semibold text-foreground transition-colors hover:text-primary"
              >
                {policy.name}
              </Link>
            </div>

            {responders.length > 0 ? (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="mr-1 inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-300">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
                  On call now
                </span>
                {responders.map(responder => (
                  <span
                    key={responder.id}
                    className="inline-flex items-center gap-1.5 rounded-full border border-border/80 bg-background py-0.5 pl-1 pr-2.5 text-xs font-medium text-foreground shadow-2xs"
                  >
                    <UserAvatar
                      userId={responder.id}
                      name={responder.name}
                      avatarUrl={responder.avatarUrl}
                      gender={responder.gender}
                      size="xs"
                      className="h-4 w-4"
                      aria-hidden
                    />
                    <span className="max-w-[140px] truncate">{responder.name || 'Responder'}</span>
                  </span>
                ))}
              </div>
            ) : policy.steps.length > 0 ? (
              <span className="text-xs text-muted-foreground">
                No active user shift resolved on step 1 right now
              </span>
            ) : null}
          </div>

          {policy.steps.length > 0 ? (
            <ol className="relative space-y-2.5 pl-1">
              {policy.steps.map((step, index) => {
                const { Icon, label } = stepKindMeta(step.kind);
                const isLast = index === policy.steps.length - 1;
                return (
                  <li key={step.id} className="relative flex items-center gap-3">
                    {!isLast && (
                      <span
                        aria-hidden="true"
                        className="absolute left-[13px] top-7 h-[calc(100%-6px)] w-px bg-border"
                      />
                    )}
                    <span
                      className={cn(
                        'relative z-10 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border text-xs font-semibold tabular-nums shadow-2xs',
                        index === 0
                          ? 'border-primary/40 bg-primary/10 text-primary'
                          : 'border-border bg-card text-muted-foreground'
                      )}
                    >
                      {index + 1}
                    </span>

                    <div className="flex min-w-0 flex-1 items-center justify-between gap-2 rounded-lg border border-border/80 bg-card px-3 py-2">
                      <div className="flex min-w-0 items-center gap-2">
                        <Icon
                          className="h-3.5 w-3.5 shrink-0 text-muted-foreground"
                          aria-hidden="true"
                        />
                        <span className="truncate text-sm font-medium text-foreground">
                          {step.target}
                        </span>
                        <span className="hidden rounded bg-muted px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground sm:inline">
                          {label}
                        </span>
                      </div>

                      <span
                        className={cn(
                          'shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-medium tabular-nums',
                          step.delayMinutes === 0
                            ? 'border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:border-emerald-500/30 dark:text-emerald-300'
                            : 'border-border bg-muted/60 text-muted-foreground'
                        )}
                      >
                        {step.delayMinutes === 0 ? 'Immediately' : `+${step.delayMinutes} min`}
                      </span>
                    </div>
                  </li>
                );
              })}
            </ol>
          ) : (
            <InlineNotice tone="warning" title="No escalation levels configured">
              Add at least one target to {policy.name} so incidents page an active responder.
            </InlineNotice>
          )}
        </div>
      ) : (
        <InlineNotice tone="warning" title="Nobody is paged">
          {serviceName} has no escalation policy attached, so triggered alerts do not notify an
          on-call responder.
        </InlineNotice>
      )}
    </SettingsSection>
  );
}
