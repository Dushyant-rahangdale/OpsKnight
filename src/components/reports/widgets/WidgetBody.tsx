'use client';

import dynamic from 'next/dynamic';
import Link from 'next/link';
import { AlertTriangle, CheckCircle2, CircleAlert } from 'lucide-react';
import DeltaBadge from '@/components/analytics/DeltaBadge';
import Heatmap from '@/components/analytics/Heatmap';
import MetricChangeWhy from '@/components/analytics/MetricChangeWhy';
import { describeDelta } from '@/components/analytics/format';
import { toneClasses } from '@/components/patterns';
import { Skeleton } from '@/components/ui/shadcn/skeleton';
import type { CatalogEntry, ReportUnit, ReportViz } from '@/lib/reports/catalog';
import type {
  BreakdownData,
  NumberData,
  SeriesData,
  TableData,
  WidgetConfig,
  WidgetData,
} from '@/lib/reports/dashboard-model';
import { cn } from '@/lib/utils';
import { formatReportValue } from './format';

const chartPlaceholder = () => <Skeleton className="h-full min-h-24 w-full" />;
const SeriesChart = dynamic(() => import('./ReportCharts').then(m => m.SeriesChart), {
  ssr: false,
  loading: chartPlaceholder,
});
const Donut = dynamic(() => import('./ReportCharts').then(m => m.Donut), {
  ssr: false,
  loading: chartPlaceholder,
});
const RankedBars = dynamic(() => import('./ReportCharts').then(m => m.RankedBars), {
  ssr: false,
  loading: chartPlaceholder,
});

type BodyProps = {
  entry: CatalogEntry;
  data: WidgetData;
  viz: ReportViz;
  config: WidgetConfig;
  currency?: string;
  /** Rows the widget has on the grid; numbers and gauges scale with it. */
  rows: number;
};

/** Threshold state for a number: higher-is-better metrics warn below, others above. */
function thresholdState(entry: CatalogEntry, value: number | null, config: WidgetConfig) {
  if (value === null) return null;
  const { warnAt, badAt } = config;
  if (warnAt === undefined && badAt === undefined) return null;
  const worse = (limit: number) => (entry.better === 'up' ? value < limit : value > limit);
  if (badAt !== undefined && worse(badAt)) return 'bad' as const;
  if (warnAt !== undefined && worse(warnAt)) return 'warn' as const;
  return 'ok' as const;
}

function ThresholdBadge({ state }: { state: 'ok' | 'warn' | 'bad' }) {
  const Icon = state === 'ok' ? CheckCircle2 : state === 'warn' ? AlertTriangle : CircleAlert;
  const tone = toneClasses(state === 'ok' ? 'ok' : state === 'warn' ? 'elevated' : 'critical').soft;
  const label = state === 'ok' ? 'On target' : state === 'warn' ? 'Watch' : 'Off target';
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-2xs font-medium',
        tone
      )}
    >
      <Icon className="h-3 w-3" aria-hidden />
      {label}
    </span>
  );
}

function deltaUnit(unit: ReportUnit) {
  return unit === 'currency' ? 'count' : unit;
}

function Sparkline({ values }: { values: Array<number | null> }) {
  const points = values
    .map((value, index) => ({ value, index }))
    .filter(p => p.value !== null) as Array<{
    value: number;
    index: number;
  }>;
  if (points.length < 2) return null;
  const max = Math.max(...points.map(p => p.value));
  const min = Math.min(...points.map(p => p.value));
  const span = max - min || 1;
  const width = 100;
  const height = 28;
  const x = (index: number) => (index / Math.max(1, values.length - 1)) * width;
  const y = (value: number) => height - 2 - ((value - min) / span) * (height - 4);
  const d = points
    .map((p, i) => `${i ? 'L' : 'M'}${x(p.index).toFixed(1)},${y(p.value).toFixed(1)}`)
    .join(' ');
  const last = points[points.length - 1];
  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      className="h-7 w-full overflow-visible"
      aria-hidden
    >
      <path
        d={`${d} L${x(last.index)},${height} L${x(points[0].index)},${height} Z`}
        fill="var(--chart-series-1)"
        opacity={0.1}
      />
      <path
        d={d}
        fill="none"
        stroke="var(--chart-series-1)"
        strokeWidth={1.5}
        vectorEffect="non-scaling-stroke"
      />
      <circle cx={x(last.index)} cy={y(last.value)} r={2.5} fill="var(--chart-series-1)" />
    </svg>
  );
}

function NumberView({
  entry,
  data,
  config,
  currency,
  rows,
}: Omit<BodyProps, 'viz'> & { data: NumberData }) {
  const delta =
    data.previous === undefined
      ? null
      : describeDelta(data.value, data.previous ?? null, deltaUnit(entry.unit), entry.better);
  const state = thresholdState(entry, data.value, config);
  const target = config.target;
  return (
    <div className="flex h-full min-h-0 flex-col justify-between gap-2">
      <div>
        <p
          className={cn(
            'font-display font-semibold tabular-nums leading-none tracking-tight',
            // "No data" is a state, not a figure: smaller and muted so it does not read as a value.
            data.value === null
              ? 'text-xl text-muted-foreground'
              : rows >= 3
                ? 'text-4xl sm:text-5xl'
                : 'text-3xl'
          )}
        >
          {data.value === null ? 'No data' : formatReportValue(data.value, entry.unit, currency)}
        </p>
        <div className="mt-2 flex min-h-5 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
          {delta && <DeltaBadge delta={delta} compact />}
          {state && <ThresholdBadge state={state} />}
          {target !== undefined && (
            <span className="tabular-nums">
              Target {formatReportValue(target, entry.unit, currency)}
            </span>
          )}
          {data.caption ? (
            <span className="truncate">{data.caption}</span>
          ) : (
            data.value === null && <span>Nothing to measure for these filters yet.</span>
          )}
        </div>
      </div>
      {data.unusual && (
        <p
          className={cn(
            'inline-flex max-w-full items-center gap-1 self-start rounded-full border px-2 py-0.5 text-2xs font-medium',
            toneClasses('elevated').soft
          )}
          title={data.unusual}
        >
          <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden />
          <span className="truncate">{data.unusual}</span>
        </p>
      )}
      {data.why && <MetricChangeWhy {...data.why} />}
      {/* A two-row card has room for one extra line: the Unusual note takes the sparkline's place. */}
      {data.spark && rows >= (data.unusual ? 3 : 2) && <Sparkline values={data.spark} />}
    </div>
  );
}

/** A 240° arc. The target is a tick on the arc; the fill turns to a status tone only with a label. */
function GaugeView({
  entry,
  data,
  config,
  currency,
}: Omit<BodyProps, 'viz' | 'rows'> & { data: NumberData }) {
  const max =
    entry.unit === 'percent' ? 100 : Math.max(config.target ?? 0, data.value ?? 0) * 1.25 || 1;
  const value = data.value === null ? 0 : Math.max(0, Math.min(max, data.value));
  const ratio = value / max;
  const target = config.target ?? entry.target;
  const r = 40;
  const cx = 50;
  const cy = 52;
  const start = (210 * Math.PI) / 180;
  const sweep = (240 * Math.PI) / 180;
  const point = (fraction: number, radius = r) => {
    const angle = start - sweep * fraction;
    return [cx + radius * Math.cos(angle), cy - radius * Math.sin(angle)] as const;
  };
  const arc = (fraction: number) => {
    const [x0, y0] = point(0);
    const [x1, y1] = point(fraction);
    const large = sweep * fraction > Math.PI ? 1 : 0;
    return `M${x0.toFixed(2)},${y0.toFixed(2)} A${r},${r} 0 ${large} 1 ${x1.toFixed(2)},${y1.toFixed(2)}`;
  };
  const meets =
    target === undefined || data.value === null
      ? null
      : entry.better === 'down'
        ? data.value <= target
        : data.value >= target;
  const delta =
    data.previous === undefined
      ? null
      : describeDelta(data.value, data.previous ?? null, deltaUnit(entry.unit), entry.better);
  const [tx0, ty0] = target !== undefined ? point(Math.min(1, target / max), r - 7) : [0, 0];
  const [tx1, ty1] = target !== undefined ? point(Math.min(1, target / max), r + 7) : [0, 0];
  return (
    // Arc on the left, sized to the card height; value and status on the right, so any widget
    // height from two rows up fits without overflow.
    <div className="flex h-full min-h-0 items-center gap-3">
      <svg
        viewBox="0 0 100 82"
        className="aspect-[100/82] h-full max-h-32 min-h-12 max-w-[45%] shrink-0"
        aria-hidden
      >
        <path
          d={arc(1)}
          fill="none"
          stroke="hsl(var(--ui-muted))"
          strokeWidth={9}
          strokeLinecap="round"
        />
        {data.value !== null && ratio > 0 && (
          <path
            d={arc(Math.max(0.005, ratio))}
            fill="none"
            stroke={meets === false ? 'hsl(var(--ui-destructive))' : 'var(--chart-series-1)'}
            strokeWidth={9}
            strokeLinecap="round"
          />
        )}
        {target !== undefined && (
          <line
            x1={tx0}
            y1={ty0}
            x2={tx1}
            y2={ty1}
            stroke="hsl(var(--ui-foreground))"
            strokeWidth={1.5}
          />
        )}
      </svg>
      <div className="min-w-0 space-y-1.5">
        <p
          className={cn(
            'font-display text-3xl font-semibold leading-none tabular-nums tracking-tight',
            data.value === null && 'text-muted-foreground'
          )}
        >
          {data.value === null ? 'No data' : formatReportValue(data.value, entry.unit, currency)}
        </p>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
          {meets !== null && <ThresholdBadge state={meets ? 'ok' : 'bad'} />}
          {delta && <DeltaBadge delta={delta} compact />}
          {target !== undefined && (
            <span className="tabular-nums">
              Target {formatReportValue(target, entry.unit, currency)}
            </span>
          )}
          {data.caption && <span className="truncate">{data.caption}</span>}
        </div>
      </div>
    </div>
  );
}

export function TableView({ data, currency }: { data: TableData; currency?: string }) {
  if (!data.rows.length) return <EmptyBody />;
  const [first, ...rest] = data.columns;
  return (
    <div className="h-full min-h-0 overflow-auto">
      <table className="w-full text-sm">
        <thead className="sticky top-0 z-10 bg-card">
          <tr className="border-b text-left text-xs text-muted-foreground">
            {data.columns.map(column => (
              <th
                key={column.key}
                scope="col"
                className={cn('py-2 pr-3 font-medium', column.unit !== 'text' && 'text-right')}
              >
                {column.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {data.rows.map(row => (
            <tr key={row.id} className="border-b last:border-0 hover:bg-muted/50">
              <th scope="row" className="max-w-56 truncate py-2 pr-3 text-left font-medium">
                {row.href ? (
                  <Link
                    href={row.href}
                    className="hover:underline focus-visible:underline"
                    {...(row.href.startsWith('http')
                      ? { target: '_blank', rel: 'noreferrer' }
                      : {})}
                  >
                    {String(row.cells[first.key] ?? '—')}
                  </Link>
                ) : (
                  String(row.cells[first.key] ?? '—')
                )}
              </th>
              {rest.map(column => (
                <td
                  key={column.key}
                  className={cn('py-2 pr-3 tabular-nums', column.unit !== 'text' && 'text-right')}
                >
                  {formatReportValue(row.cells[column.key] ?? null, column.unit, currency)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {data.truncated && (
        <p className="pt-2 text-xs text-muted-foreground">Showing the top {data.rows.length}.</p>
      )}
    </div>
  );
}

function seriesTable(data: SeriesData, unit: ReportUnit): TableData {
  return {
    kind: 'table',
    columns: [
      { key: 'bucket', label: 'Period', unit: 'text' },
      ...data.series.map(series => ({ key: series.key, label: series.label, unit })),
    ],
    rows: data.points.map(point => ({
      id: point.bucket,
      cells: {
        bucket: point.bucket.replace('T00:00:00', '').replace('T', ' ').slice(0, 16),
        ...point.values,
      },
    })),
  };
}

function breakdownTable(data: BreakdownData, unit: ReportUnit): TableData {
  const hasPrevious = data.items.some(
    item => item.previous !== undefined && item.previous !== null
  );
  return {
    kind: 'table',
    columns: [
      { key: 'label', label: 'Name', unit: 'text' },
      { key: 'value', label: 'Value', unit },
      ...(hasPrevious ? [{ key: 'previous', label: 'Previous', unit }] : []),
    ],
    rows: data.items.map((item, index) => ({
      id: item.key ?? `none-${index}`,
      cells: { label: item.label, value: item.value, previous: item.previous ?? null },
    })),
  };
}

function heatmapTable(data: { counts: number[][] }): TableData {
  const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  return {
    kind: 'table',
    columns: [
      { key: 'day', label: 'Day', unit: 'text' },
      ...Array.from({ length: 24 }, (_, hour) => ({
        key: `h${hour}`,
        label: String(hour).padStart(2, '0'),
        unit: 'count' as const,
      })),
    ],
    rows: data.counts.map((hours, day) => ({
      // eslint-disable-next-line security/detect-object-injection -- numeric weekday index
      id: days[day] ?? String(day),
      cells: Object.fromEntries([
        // eslint-disable-next-line security/detect-object-injection -- numeric weekday index
        ['day', days[day] ?? String(day)],
        ...hours.map((c, h) => [`h${h}`, c]),
      ]),
    })),
  };
}

export function EmptyBody({
  message = 'Nothing in this period for these filters.',
}: {
  message?: string;
}) {
  return (
    <div className="flex h-full min-h-16 items-center justify-center rounded-md border border-dashed px-3 text-center text-sm text-muted-foreground">
      {message}
    </div>
  );
}

/** Very small markdown: "# " and "## " headings, blank-line paragraphs. No HTML. */
export function NoteView({ text }: { text?: string }) {
  const blocks = (text ?? '')
    .split(/\n{2,}/)
    .map(block => block.trim())
    .filter(Boolean);
  if (!blocks.length) {
    return (
      <p className="text-sm text-muted-foreground">Add a heading or note in the widget settings.</p>
    );
  }
  return (
    <div className="space-y-2">
      {blocks.map((block, index) =>
        block.startsWith('# ') ? (
          <h3 key={index} className="font-display text-lg font-semibold">
            {block.slice(2)}
          </h3>
        ) : block.startsWith('## ') ? (
          <h4 key={index} className="text-sm font-semibold">
            {block.slice(3)}
          </h4>
        ) : (
          <p key={index} className="whitespace-pre-line text-sm text-muted-foreground">
            {block}
          </p>
        )
      )}
    </div>
  );
}

function isEmpty(data: WidgetData): boolean {
  switch (data.kind) {
    case 'series':
      return data.points.length === 0;
    case 'breakdown':
      return data.items.length === 0 || data.items.every(item => item.value === 0);
    case 'table':
      return data.rows.length === 0;
    case 'heatmap':
      return data.max === 0;
    default:
      return false;
  }
}

export default function WidgetBody(props: BodyProps) {
  const { entry, data, viz, config, currency } = props;
  if (data.kind === 'note') return <NoteView text={config.text} />;
  if (isEmpty(data)) return <EmptyBody />;
  switch (data.kind) {
    case 'number':
      return viz === 'gauge' ? (
        <GaugeView entry={entry} data={data} config={config} currency={currency} />
      ) : (
        <NumberView {...props} data={data} />
      );
    case 'series':
      return viz === 'table' ? (
        <TableView data={seriesTable(data, entry.unit)} currency={currency} />
      ) : (
        <SeriesChart data={data} viz={viz} unit={entry.unit} />
      );
    case 'breakdown':
      if (viz === 'table')
        return <TableView data={breakdownTable(data, entry.unit)} currency={currency} />;
      if (viz === 'donut') return <Donut data={data} unit={entry.unit} currency={currency} />;
      return (
        <RankedBars data={data} unit={entry.unit} currency={currency} limit={config.limit ?? 8} />
      );
    case 'table':
      return <TableView data={data} currency={currency} />;
    case 'heatmap':
      return viz === 'table' ? (
        <TableView data={heatmapTable(data)} />
      ) : (
        <Heatmap counts={data.counts} max={data.max} fill />
      );
  }
}

/** The table form of any widget, for the "View as table" action on charts. */
export function asTable(data: WidgetData, unit: ReportUnit): TableData | null {
  switch (data.kind) {
    case 'series':
      return seriesTable(data, unit);
    case 'breakdown':
      return breakdownTable(data, unit);
    case 'heatmap':
      return heatmapTable(data);
    case 'table':
      return data;
    default:
      return null;
  }
}
