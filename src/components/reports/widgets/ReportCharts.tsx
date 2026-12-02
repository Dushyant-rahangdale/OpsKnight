'use client';

import {
  Area,
  Bar,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { formatBucket } from '@/components/analytics/format';
import type { ReportUnit, ReportViz } from '@/lib/reports/catalog';
import type { BreakdownData, SeriesData } from '@/lib/reports/dashboard-model';
import { formatReportValue, formatTick } from './format';

/**
 * Chart marks for report widgets. One hue family (the analytics teal ramp): other hues mean
 * status in this product. Ordered series take ordinal steps; the previous period is a dashed
 * neutral line. Every chart has a table view in the widget, so no value is colour-only.
 */

const AXIS = { fontSize: 11, fill: 'hsl(var(--ui-muted-foreground))' };
const PREVIOUS = 'hsl(var(--ui-muted-foreground))';
const SURFACE = 'hsl(var(--ui-card))';

/** Fixed order: a series keeps its colour when others are hidden. */
const SERIES_COLORS: Record<string, string> = {
  high: 'var(--chart-ordinal-3)',
  medium: 'var(--chart-ordinal-2)',
  low: 'var(--chart-ordinal-1)',
  overnight: 'var(--chart-ordinal-3)',
  evening: 'var(--chart-ordinal-1)',
  mtta: 'var(--chart-series-1)',
  mttr: 'var(--chart-series-2)',
};
const FALLBACK = ['var(--chart-series-1)', 'var(--chart-series-2)', 'var(--chart-ordinal-1)'];

export function seriesColor(key: string, index: number, previous?: boolean): string {
  if (previous) return PREVIOUS;
  return Object.prototype.hasOwnProperty.call(SERIES_COLORS, key)
    ? // eslint-disable-next-line security/detect-object-injection -- own-property checked above
      SERIES_COLORS[key]
    : FALLBACK[index % FALLBACK.length];
}

function bucketLabel(bucket: string, unit: SeriesData['bucket']) {
  return unit === 'hour'
    ? `${formatBucket(bucket, 'day')} ${formatBucket(bucket, 'hour')}`
    : formatBucket(bucket, unit);
}

function Swatch({ color, dashed }: { color: string; dashed?: boolean }) {
  return dashed ? (
    <span aria-hidden className="w-3 border-t-2 border-dashed" style={{ borderColor: color }} />
  ) : (
    <span aria-hidden className="h-2 w-2 shrink-0 rounded-full" style={{ background: color }} />
  );
}

export function ChartLegend({
  items,
}: {
  items: Array<{ label: string; color: string; dashed?: boolean }>;
}) {
  if (items.length < 2) return null;
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
      {items.map(item => (
        <li key={item.label} className="flex items-center gap-1.5">
          <Swatch color={item.color} dashed={item.dashed} />
          {item.label}
        </li>
      ))}
    </ul>
  );
}

export function SeriesChart({
  data,
  viz,
  unit,
}: {
  data: SeriesData;
  viz: ReportViz;
  unit: ReportUnit;
}) {
  const rows = data.points.map(point => ({ bucket: point.bucket, ...point.values }));
  const series = data.series.map((item, index) => ({
    ...item,
    color: seriesColor(item.key, index, item.previous),
  }));
  const stacked = viz === 'stacked';
  const current = series.filter(item => !item.previous);
  const previous = series.filter(item => item.previous);

  return (
    <div className="flex h-full min-h-0 flex-col gap-2">
      <div className="min-h-0 flex-1" aria-hidden>
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart
            data={rows}
            margin={{ top: 4, right: 8, bottom: 0, left: 0 }}
            barGap={2}
            // The wrapper is aria-hidden (the Table view carries the data), so the SVG must not take focus.
            accessibilityLayer={false}
          >
            <CartesianGrid vertical={false} stroke="var(--chart-grid)" />
            <XAxis
              dataKey="bucket"
              tick={AXIS}
              tickLine={false}
              axisLine={false}
              minTickGap={24}
              tickFormatter={value => formatBucket(String(value), data.bucket)}
            />
            <YAxis
              tick={AXIS}
              tickLine={false}
              axisLine={false}
              width={48}
              allowDecimals={unit !== 'count'}
              tickFormatter={value => formatTick(Number(value), unit)}
            />
            <Tooltip
              isAnimationActive={false}
              cursor={
                viz === 'line' || viz === 'area'
                  ? { stroke: 'hsl(var(--ui-muted-foreground))', strokeDasharray: '3 3' }
                  : { fill: 'hsl(var(--ui-muted))', opacity: 0.5 }
              }
              content={({ active, payload, label }) => {
                if (!active || !payload?.length) return null;
                const row = payload[0].payload as Record<string, number | null>;
                const total = stacked
                  ? current.reduce((sum, item) => sum + (Number(row[item.key]) || 0), 0)
                  : null;
                return (
                  <div className="min-w-40 rounded-md border bg-popover px-3 py-2 text-xs text-popover-foreground shadow-md">
                    <p className="mb-1 font-medium">{bucketLabel(String(label), data.bucket)}</p>
                    {[...series].reverse().map(item => (
                      <p
                        key={item.key}
                        className="flex items-center justify-between gap-4 tabular-nums"
                      >
                        <span className="flex items-center gap-1.5 text-muted-foreground">
                          <Swatch color={item.color} dashed={item.previous} />
                          {item.label}
                        </span>
                        <span className="font-medium">
                          {formatReportValue(row[item.key] ?? null, unit)}
                        </span>
                      </p>
                    ))}
                    {total !== null && current.length > 1 && (
                      <p className="mt-1 flex justify-between gap-4 border-t pt-1 tabular-nums">
                        <span className="text-muted-foreground">Total</span>
                        <span className="font-medium">{formatReportValue(total, unit)}</span>
                      </p>
                    )}
                  </div>
                );
              }}
            />
            {current.map((item, index) => {
              if (viz === 'bar' || viz === 'stacked') {
                const top = !stacked || index === current.length - 1;
                return (
                  <Bar
                    key={item.key}
                    dataKey={item.key}
                    stackId={stacked ? 'total' : undefined}
                    fill={item.color}
                    stroke={SURFACE}
                    strokeWidth={stacked ? 1 : 0}
                    radius={top ? [4, 4, 0, 0] : 0}
                    maxBarSize={28}
                    isAnimationActive={false}
                  />
                );
              }
              if (viz === 'area') {
                return (
                  <Area
                    key={item.key}
                    type="monotone"
                    dataKey={item.key}
                    stroke={item.color}
                    strokeWidth={2}
                    fill={item.color}
                    fillOpacity={0.12}
                    connectNulls
                    dot={false}
                    activeDot={{ r: 4, strokeWidth: 2, stroke: SURFACE }}
                    isAnimationActive={false}
                  />
                );
              }
              return (
                <Line
                  key={item.key}
                  type="monotone"
                  dataKey={item.key}
                  stroke={item.color}
                  strokeWidth={2}
                  dot={false}
                  activeDot={{ r: 4, strokeWidth: 2, stroke: SURFACE }}
                  connectNulls
                  isAnimationActive={false}
                />
              );
            })}
            {previous.map(item => (
              <Line
                key={item.key}
                type="monotone"
                dataKey={item.key}
                stroke={item.color}
                strokeWidth={2}
                strokeDasharray="4 4"
                dot={false}
                activeDot={{ r: 3, strokeWidth: 0, fill: item.color }}
                connectNulls
                isAnimationActive={false}
              />
            ))}
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      <ChartLegend
        items={series.map(item => ({
          label: item.label,
          color: item.color,
          dashed: item.previous,
        }))}
      />
    </div>
  );
}

/** Ranked horizontal bars: label, bar and value on one row. One hue; the order carries rank. */
export function RankedBars({
  data,
  unit,
  currency,
  limit = 8,
}: {
  data: BreakdownData;
  unit: ReportUnit;
  currency?: string;
  limit?: number;
}) {
  const items = [...data.items].sort((a, b) => b.value - a.value);
  const shown = items.slice(0, limit);
  const rest = items.slice(limit);
  const rows = rest.length
    ? [
        ...shown,
        {
          key: '__other',
          label: `Other (${rest.length})`,
          value: rest.reduce((s, i) => s + i.value, 0),
        },
      ]
    : shown;
  const max = Math.max(1, ...rows.map(row => row.value));
  return (
    <ul className="space-y-2">
      {rows.map(row => (
        <li
          key={row.key ?? row.label}
          className="group grid grid-cols-[minmax(0,9rem)_1fr_auto] items-center gap-3 text-sm"
        >
          <span className="truncate text-muted-foreground" title={row.label}>
            {row.label}
          </span>
          <span className="relative h-2.5 rounded-full bg-muted" aria-hidden>
            <span
              className="absolute inset-y-0 left-0 rounded-full transition-[width] duration-300"
              style={{
                width: `${Math.max(2, (row.value / max) * 100)}%`,
                background: row.key === '__other' ? PREVIOUS : 'var(--chart-series-1)',
              }}
            />
          </span>
          <span className="text-right font-medium tabular-nums">
            {formatReportValue(row.value, unit, currency)}
          </span>
        </li>
      ))}
    </ul>
  );
}

const DONUT = [
  'var(--chart-ordinal-3)',
  'var(--chart-ordinal-2)',
  'var(--chart-ordinal-1)',
  'var(--chart-seq-2)',
];

/** Share of a whole: at most four slices plus "Other", each direct-labelled in the legend. */
export function Donut({
  data,
  unit,
  currency,
}: {
  data: BreakdownData;
  unit: ReportUnit;
  currency?: string;
}) {
  const items = [...data.items].sort((a, b) => b.value - a.value);
  const top = items.slice(0, 4);
  const rest = items.slice(4);
  const slices = [
    // eslint-disable-next-line security/detect-object-injection -- numeric index into a fixed palette
    ...top.map((item, index) => ({ label: item.label, value: item.value, color: DONUT[index] })),
    ...(rest.length
      ? [{ label: 'Other', value: rest.reduce((s, i) => s + i.value, 0), color: PREVIOUS }]
      : []),
  ];
  const total = slices.reduce((s, slice) => s + slice.value, 0);
  return (
    <div className="flex h-full min-h-0 flex-col items-center gap-3 sm:flex-row">
      <div className="relative aspect-square h-full max-h-48 min-h-28" aria-hidden>
        <ResponsiveContainer width="100%" height="100%">
          <PieChart accessibilityLayer={false}>
            <Pie
              data={slices}
              dataKey="value"
              nameKey="label"
              innerRadius="62%"
              outerRadius="100%"
              stroke={SURFACE}
              strokeWidth={2}
              isAnimationActive={false}
            >
              {slices.map(slice => (
                <Cell key={slice.label} fill={slice.color} />
              ))}
            </Pie>
            <Tooltip
              isAnimationActive={false}
              content={({ active, payload }) => {
                if (!active || !payload?.length) return null;
                const slice = payload[0].payload as (typeof slices)[number];
                return (
                  <div className="rounded-md border bg-popover px-3 py-2 text-xs shadow-md">
                    <p className="font-medium">{slice.label}</p>
                    <p className="tabular-nums text-muted-foreground">
                      {formatReportValue(slice.value, unit, currency)} ·{' '}
                      {total ? Math.round((slice.value / total) * 100) : 0}%
                    </p>
                  </div>
                );
              }}
            />
          </PieChart>
        </ResponsiveContainer>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
          <span className="text-lg font-semibold tabular-nums">
            {formatReportValue(total, unit, currency)}
          </span>
          <span className="text-2xs text-muted-foreground">total</span>
        </div>
      </div>
      <ul className="min-w-0 flex-1 space-y-1.5 text-sm">
        {slices.map(slice => (
          <li key={slice.label} className="flex items-center justify-between gap-3">
            <span className="flex min-w-0 items-center gap-2">
              <Swatch color={slice.color} />
              <span className="truncate">{slice.label}</span>
            </span>
            <span className="tabular-nums text-muted-foreground">
              {formatReportValue(slice.value, unit, currency)}
              <span className="ml-1.5 text-2xs">
                {total ? Math.round((slice.value / total) * 100) : 0}%
              </span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
