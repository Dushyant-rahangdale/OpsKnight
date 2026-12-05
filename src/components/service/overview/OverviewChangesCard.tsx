import Link from 'next/link';
import {
  ArrowRight,
  ChevronRight,
  Clock,
  GitCommitHorizontal,
  Rocket,
  SlidersHorizontal,
} from 'lucide-react';
import { SettingsSection } from '@/components/settings/layout/SettingsSection';
import { Badge } from '@/components/ui/shadcn/badge';
import { Button } from '@/components/ui/shadcn/button';
import { cn } from '@/lib/utils';
import type { OverviewChangeEvent } from './types';

type OverviewChangesCardProps = {
  serviceName: string;
  href: string;
  items: OverviewChangeEvent[];
};

function changeKindMeta(kind: string) {
  switch (kind) {
    case 'DEPLOYMENT':
      return {
        Icon: Rocket,
        label: 'Deploy',
        chip: 'border-sky-500/25 bg-sky-500/10 text-sky-700 dark:border-sky-500/30 dark:text-sky-300',
      };
    case 'CONFIG':
      return {
        Icon: SlidersHorizontal,
        label: 'Config',
        chip: 'border-amber-500/25 bg-amber-500/10 text-amber-700 dark:border-amber-500/30 dark:text-amber-300',
      };
    default:
      return {
        Icon: GitCommitHorizontal,
        label: kind.toLowerCase().replace(/_/g, ' '),
        chip: 'border-border bg-muted/70 text-muted-foreground',
      };
  }
}

/** Recent deployment and configuration change feed for incident correlation. */
export function OverviewChangesCard({ serviceName, href, items }: OverviewChangesCardProps) {
  return (
    <SettingsSection
      title="Recent changes & deploys"
      description="Recent releases and config updates recorded against this service."
      icon={<GitCommitHorizontal className="h-4 w-4" />}
      badge={
        items.length > 0 ? (
          <Badge variant="secondary" size="xs" className="tabular-nums">
            {items.length} recent
          </Badge>
        ) : undefined
      }
      action={
        <Button asChild variant="outline" size="sm" className="gap-1.5">
          <Link href={href}>
            <span>Changelog</span>
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </Button>
      }
      contentClassName={items.length > 0 ? 'divide-y divide-border/80' : 'py-4'}
    >
      {items.length === 0 ? (
        <div className="flex flex-col gap-2 rounded-lg border border-dashed border-border/80 bg-muted/20 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <p className="text-sm font-medium text-foreground">No changes recorded yet</p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Send release events from GitHub, GitLab, or CI pipelines to correlate deploys with{' '}
              {serviceName} incidents.
            </p>
          </div>
          <Link
            href={href}
            className="shrink-0 text-xs font-medium text-foreground underline-offset-4 hover:underline"
          >
            View change log
          </Link>
        </div>
      ) : (
        items.map(change => {
          const kind = changeKindMeta(change.kind);
          const KindIcon = kind.Icon;
          const rowContent = (
            <div className="flex items-start justify-between gap-3">
              <div className="flex min-w-0 items-start gap-3">
                <span
                  aria-hidden="true"
                  className={cn(
                    'mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md border',
                    kind.chip
                  )}
                >
                  <KindIcon className="h-3.5 w-3.5" />
                </span>
                <div className="min-w-0 space-y-1">
                  <p className="truncate text-sm font-medium text-foreground">{change.summary}</p>
                  <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                    <span className="capitalize">{kind.label}</span>
                    {change.version && (
                      <span className="rounded border border-border/80 bg-muted/60 px-1.5 py-px font-mono text-[11px] text-foreground">
                        {change.version}
                      </span>
                    )}
                    <span className="rounded bg-muted/70 px-1.5 py-px text-[11px]">
                      {change.source}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Clock className="h-3 w-3" aria-hidden="true" />
                      {change.occurredLabel}
                    </span>
                  </div>
                </div>
              </div>
              {change.canOpen && (
                <ChevronRight
                  className="mt-1 h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-foreground"
                  aria-hidden="true"
                />
              )}
            </div>
          );

          if (!change.canOpen) {
            return (
              <div key={change.id} className="py-3">
                {rowContent}
              </div>
            );
          }

          return (
            <Link
              key={change.id}
              href={`/changes/${change.id}`}
              className="group -mx-4 block px-4 py-3 transition-colors hover:bg-muted/45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:-mx-6 md:px-6"
            >
              {rowContent}
            </Link>
          );
        })
      )}
    </SettingsSection>
  );
}
