'use client';

import Link from 'next/link';
import { useState, type ReactNode } from 'react';
import {
  ArrowUpRight,
  BarChart3,
  Copy,
  GripVertical,
  ListTree,
  MoreHorizontal,
  RefreshCw,
  Settings2,
  Sparkles,
  Table2,
  Trash2,
} from 'lucide-react';
import IncidentDrillSheet from '@/components/analytics/IncidentDrillSheet';
import { openSquire, squireAvailable } from '@/components/squire/squire-bus';
import MetricInfo from '@/components/analytics/MetricInfo';
import { ErrorState } from '@/components/patterns';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/shadcn/dropdown-menu';
import { Skeleton } from '@/components/ui/shadcn/skeleton';
import { getCatalogEntry } from '@/lib/reports/catalog';
import {
  mergeFilterQuery,
  widgetTitle,
  widgetPeriodLabel,
  widgetViz,
  type DashboardWidgetView,
} from '@/lib/reports/dashboard-model';
import { cn } from '@/lib/utils';
import type { WidgetState } from './useWidgetData';
import WidgetBody, { TableView, asTable } from './widgets/WidgetBody';

const ICON_BUTTON =
  'inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring';

function relative(iso: string) {
  const seconds = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (seconds < 60) return 'just now';
  if (seconds < 3600) return `${Math.round(seconds / 60)}m ago`;
  return `${Math.round(seconds / 3600)}h ago`;
}

export function WidgetSkeleton({ shape }: { shape: string }) {
  return shape === 'number' ? (
    <div className="space-y-3" aria-hidden>
      <Skeleton className="h-9 w-28" />
      <Skeleton className="h-4 w-20" />
    </div>
  ) : (
    <Skeleton className="h-full min-h-20 w-full" aria-hidden />
  );
}

export default function WidgetCard({
  widget,
  state,
  filters,
  editing,
  selected,
  onRetry,
  onConfigure,
  onDuplicate,
  onRemove,
  dragHandle,
  resizeHandle,
  publicView = false,
}: {
  /** Public share link: no drill-down, menus or links into the app. */
  publicView?: boolean;
  widget: DashboardWidgetView;
  state: WidgetState | undefined;
  /** Dashboard filters (query string), for drill-down. */
  filters: string;
  editing: boolean;
  selected?: boolean;
  onRetry: () => void;
  onConfigure?: () => void;
  onDuplicate?: () => void;
  onRemove?: () => void;
  dragHandle?: ReactNode;
  resizeHandle?: ReactNode;
}) {
  const [asTableView, setAsTableView] = useState(false);
  const entry = getCatalogEntry(widget.metricKey);
  if (!entry) return null;
  const viz = widgetViz(widget);
  const title = widgetTitle(widget);
  const isNote = entry.shape === 'note';
  const result =
    state?.status === 'ready'
      ? state.result
      : state?.status === 'loading'
        ? state.previous
        : undefined;
  const ready = result?.ok ? result : null;
  const drillQuery = mergeFilterQuery(filters, widget.config.filters);
  const ownPeriod = widgetPeriodLabel(widget.config);
  const tableForm =
    ready && entry.shape !== 'number' && entry.shape !== 'table'
      ? asTable(ready.data, entry.unit)
      : null;
  const refreshing = state?.status === 'loading' && Boolean(state.previous);

  const body = (() => {
    if (isNote)
      return (
        <WidgetBody
          entry={entry}
          data={{ kind: 'note' }}
          viz="note"
          config={widget.config}
          rows={widget.position.h}
        />
      );
    if (state?.status === 'error') {
      return (
        <ErrorState
          variant="inline"
          title="Couldn't load"
          message={state.message}
          onRetry={onRetry}
        />
      );
    }
    if (result && !result.ok) {
      return (
        <div className="flex h-full items-center justify-center px-2 text-center text-sm text-muted-foreground">
          {result.error}
        </div>
      );
    }
    if (!ready) return <WidgetSkeleton shape={entry.shape} />;
    if (asTableView && tableForm) return <TableView data={tableForm} currency={ready.currency} />;
    return (
      <WidgetBody
        entry={entry}
        data={ready.data}
        viz={viz}
        config={widget.config}
        currency={ready.currency}
        rows={widget.position.h}
      />
    );
  })();

  const footer =
    ready && !isNote && (widget.position.h >= 3 || entry.shape !== 'number') ? (
      <p className="truncate text-2xs text-muted-foreground" title={ready.windowNote}>
        {ready.windowNote ? `${ready.windowNote} · ` : ''}Updated {relative(ready.asOf)}
      </p>
    ) : null;

  return (
    <section
      aria-label={title}
      className={cn(
        'group/widget relative flex h-full min-h-0 flex-col rounded-lg border bg-card shadow-xs transition-shadow',
        isNote && !editing && 'border-transparent bg-transparent shadow-none',
        editing && 'hover:shadow-md',
        selected && 'ring-2 ring-ring'
      )}
    >
      <header
        // print-include: the global print sheet hides every <header> not marked to keep.
        className={cn(
          'print-include flex items-start gap-1 px-3 pt-2.5 sm:px-4',
          isNote && !editing && 'hidden'
        )}
      >
        {dragHandle}
        <div className="min-w-0 flex-1 pt-1">
          {/* h2: widget titles sit directly under the page's h1. */}
          <h2 className="flex items-center gap-1 text-sm font-medium">
            <span className="truncate">{title}</span>
            {ownPeriod && (
              <span
                className="shrink-0 rounded border px-1 text-2xs font-normal text-muted-foreground"
                title="This widget uses its own period, not the dashboard's"
              >
                {ownPeriod}
              </span>
            )}
            {!isNote && !publicView && (
              <MetricInfo
                definitions={[
                  {
                    label: entry.label,
                    description: entry.windowNote
                      ? `${entry.description} ${entry.windowNote}`
                      : entry.description,
                  },
                ]}
              />
            )}
          </h2>
        </div>
        <div className="flex shrink-0 items-center">
          {refreshing && (
            <RefreshCw
              className="mr-1 h-3.5 w-3.5 animate-spin text-muted-foreground"
              aria-label="Refreshing"
            />
          )}
          {!editing && !publicView && entry.drill && ready && (
            <IncidentDrillSheet
              drill={entry.drill}
              query={drillQuery}
              title={`Incidents behind “${title}”`}
              label={`Show the incidents behind ${title}`}
              scopeNote={
                ownPeriod ? `${ownPeriod.toLowerCase()}, other filters as the page` : undefined
              }
              className={ICON_BUTTON}
            >
              <ListTree className="h-4 w-4" aria-hidden />
            </IncidentDrillSheet>
          )}
          {!publicView && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button type="button" className={ICON_BUTTON} aria-label={`${title} options`}>
                  <MoreHorizontal className="h-4 w-4" aria-hidden />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-52">
                {editing ? (
                  <>
                    <DropdownMenuItem onSelect={onConfigure}>
                      <Settings2 className="mr-2 h-4 w-4" aria-hidden /> Edit widget
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={onDuplicate}>
                      <Copy className="mr-2 h-4 w-4" aria-hidden /> Duplicate
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      onSelect={onRemove}
                      className="text-destructive focus:text-destructive"
                    >
                      <Trash2 className="mr-2 h-4 w-4" aria-hidden /> Remove
                    </DropdownMenuItem>
                  </>
                ) : (
                  <>
                    {tableForm && (
                      <DropdownMenuItem onSelect={() => setAsTableView(value => !value)}>
                        {asTableView ? (
                          <BarChart3 className="mr-2 h-4 w-4" aria-hidden />
                        ) : (
                          <Table2 className="mr-2 h-4 w-4" aria-hidden />
                        )}
                        {asTableView ? 'Show chart' : 'Show as table'}
                      </DropdownMenuItem>
                    )}
                    {!isNote && (
                      <DropdownMenuItem onSelect={onRetry}>
                        <RefreshCw className="mr-2 h-4 w-4" aria-hidden /> Refresh
                      </DropdownMenuItem>
                    )}
                    {!isNote && squireAvailable() && (
                      <DropdownMenuItem
                        onSelect={() =>
                          // Squire knows the page and its filters; the question names the widget.
                          openSquire(
                            `Explain the “${title}” widget${ownPeriod ? ` (${ownPeriod.toLowerCase()})` : ''}: what it shows now, how it compares with the previous period, and what is driving it.`
                          )
                        }
                      >
                        <Sparkles className="mr-2 h-4 w-4" aria-hidden /> Ask Squire about this
                      </DropdownMenuItem>
                    )}
                    {entry.href && (
                      <DropdownMenuItem asChild>
                        <Link href={entry.href}>
                          <ArrowUpRight className="mr-2 h-4 w-4" aria-hidden /> Open details
                        </Link>
                      </DropdownMenuItem>
                    )}
                    {onConfigure && (
                      <DropdownMenuItem onSelect={onConfigure}>
                        <Settings2 className="mr-2 h-4 w-4" aria-hidden /> Edit widget
                      </DropdownMenuItem>
                    )}
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      </header>
      <div
        className={cn('min-h-0 flex-1 px-3 pb-2 pt-1 sm:px-4', isNote && !editing && 'px-1 pt-2')}
      >
        {body}
      </div>
      {footer && <div className="px-3 pb-2 sm:px-4">{footer}</div>}
      {resizeHandle}
    </section>
  );
}

export function DragGrip(props: React.HTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      {...props}
      className={cn(
        'mt-0.5 inline-flex h-7 w-5 shrink-0 cursor-grab touch-none items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground active:cursor-grabbing focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring',
        props.className
      )}
    >
      <GripVertical className="h-4 w-4" aria-hidden />
    </button>
  );
}
