import Link from 'next/link';
import { ArrowDownRight, ArrowRight, ArrowUpRight, Building2, GitBranch } from 'lucide-react';
import { SettingsSection } from '@/components/settings/layout/SettingsSection';
import { toneClasses } from '@/components/patterns/status-tone';
import { Badge } from '@/components/ui/shadcn/badge';
import { Button } from '@/components/ui/shadcn/button';
import { cn } from '@/lib/utils';
import type { OverviewBusinessService, OverviewDependencyNode } from './types';

type OverviewTopologyCardProps = {
  serviceName: string;
  graphHref: string;
  upstream: OverviewDependencyNode[];
  downstream: OverviewDependencyNode[];
  businessServices: OverviewBusinessService[];
};

function serviceStatusDot(status: string): string {
  switch (status) {
    case 'CRITICAL':
      return toneClasses('critical').solid;
    case 'DEGRADED':
    case 'MAINTENANCE':
      return toneClasses('elevated').solid;
    case 'OPERATIONAL':
    default:
      return toneClasses('ok').solid;
  }
}

function DependencyList({
  title,
  emptyLabel,
  nodes,
  Icon,
}: {
  title: string;
  emptyLabel: string;
  nodes: OverviewDependencyNode[];
  Icon: typeof ArrowDownRight;
}) {
  return (
    <div className="min-w-0 space-y-2 rounded-lg border border-border/80 bg-muted/20 p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
          <Icon className="h-3.5 w-3.5" aria-hidden="true" />
          {title}
        </span>
        <span className="text-[11px] font-medium tabular-nums text-muted-foreground">
          {nodes.length}
        </span>
      </div>

      {nodes.length === 0 ? (
        <p className="py-1 text-xs text-muted-foreground">{emptyLabel}</p>
      ) : (
        <ul className="space-y-1.5">
          {nodes.map(node => (
            <li key={node.id}>
              <Link
                href={`/services/${node.id}`}
                className="group flex items-center justify-between gap-2 rounded-md border border-border/75 bg-card px-2.5 py-1.5 text-sm transition-colors hover:border-border hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span className="flex min-w-0 items-center gap-2">
                  <span
                    className={cn('h-2 w-2 shrink-0 rounded-full', serviceStatusDot(node.status))}
                    aria-hidden="true"
                  />
                  <span className="truncate font-medium text-foreground group-hover:text-primary">
                    {node.name}
                  </span>
                </span>
                <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium uppercase text-muted-foreground">
                  {node.dependencyType}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Upstream dependencies, downstream consumers, and affected business capabilities. */
export function OverviewTopologyCard({
  serviceName,
  graphHref,
  upstream,
  downstream,
  businessServices,
}: OverviewTopologyCardProps) {
  const depCount = upstream.length + downstream.length + businessServices.length;

  return (
    <SettingsSection
      title="Dependencies & business impact"
      description="Connected services and customer capabilities affected if this service degrades."
      icon={<GitBranch className="h-4 w-4" />}
      badge={
        depCount > 0 ? (
          <Badge variant="secondary" size="xs" className="tabular-nums">
            {depCount} linked
          </Badge>
        ) : (
          <Badge variant="outline" size="xs">
            None mapped
          </Badge>
        )
      }
      action={
        <Button asChild variant="outline" size="sm" className="gap-1.5">
          <Link href={graphHref}>
            <GitBranch className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Dependency graph</span>
          </Link>
        </Button>
      }
      contentClassName="py-4"
    >
      {depCount === 0 ? (
        <div className="flex flex-col gap-3 rounded-lg border border-dashed border-border/80 bg-muted/20 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <p className="text-sm font-medium text-foreground">
              No dependencies or business services mapped
            </p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Map upstream data stores, downstream consumers, or customer capabilities to trace
              blast radius around {serviceName}.
            </p>
          </div>
          <Button asChild variant="outline" size="sm" className="shrink-0 gap-1.5">
            <Link href={graphHref}>
              <span>Open graph</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </Button>
        </div>
      ) : (
        <div className="space-y-4">
          {(upstream.length > 0 || downstream.length > 0) && (
            <div className="grid gap-3 sm:grid-cols-2">
              <DependencyList
                title="Depends on (upstream)"
                emptyLabel="No upstream dependencies"
                nodes={upstream}
                Icon={ArrowDownRight}
              />
              <DependencyList
                title="Powers (downstream)"
                emptyLabel="No downstream consumers"
                nodes={downstream}
                Icon={ArrowUpRight}
              />
            </div>
          )}

          {businessServices.length > 0 && (
            <div className="rounded-lg border border-border/80 bg-muted/20 p-3">
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  <Building2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Business capabilities impacted
                </span>
                <span className="text-[11px] font-medium tabular-nums text-muted-foreground">
                  {businessServices.length}
                </span>
              </div>
              <div className="flex flex-wrap gap-2">
                {businessServices.map(bs => (
                  <Link
                    key={bs.id}
                    href={`/services/business/${bs.id}`}
                    className="inline-flex items-center gap-2 rounded-lg border border-border/80 bg-card px-2.5 py-1.5 text-sm font-medium text-foreground transition-colors hover:border-border hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <span>{bs.name}</span>
                    {bs.critical && (
                      <Badge variant="danger" size="xs">
                        Critical
                      </Badge>
                    )}
                    {!bs.critical && bs.criticality && (
                      <Badge variant="secondary" size="xs">
                        {bs.criticality}
                      </Badge>
                    )}
                  </Link>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </SettingsSection>
  );
}
