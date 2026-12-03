import { parseAnalyticsParams } from '@/lib/analytics/params';
import { z } from 'zod';
import type { AnalyticsBucket } from '@/lib/analytics/window';
import {
  defaultViz,
  getCatalogEntry,
  resolveMetricKey,
  vizAllowed,
  type ReportUnit,
  type ReportViz,
} from './catalog';

/**
 * The saved shape of a dashboard and the data a widget renders. Client-safe: the builder,
 * the viewer, the API routes and the scheduled-delivery job all use these.
 */

export const GRID_COLUMNS = 12;
export const MAX_ROWS = 12;
export const MAX_WIDGETS = 40;
/** Dashboards on the metric catalog and 12-column grid; older ones were migrated in SQL. */
export const METRICS_VERSION = 2;

export type GridPosition = { x: number; y: number; w: number; h: number };

export const widgetConfigSchema = z
  .object({
    viz: z.string().max(20).optional(),
    /** Analytics query string; overrides the dashboard filters for this widget only. */
    filters: z.string().max(2000).optional(),
    compare: z.boolean().optional(),
    // Durations are stored in milliseconds, so a 30-minute MTTR target is 1,800,000; allow ~3 years.
    target: z.number().min(0).max(100_000_000_000).optional(),
    /** Colour bands for numbers and gauges. */
    warnAt: z.number().optional(),
    badAt: z.number().optional(),
    text: z.string().max(4000).optional(),
    limit: z.number().int().min(1).max(50).optional(),
  })
  .strip();

export type WidgetConfig = z.infer<typeof widgetConfigSchema>;

export const positionSchema = z.object({
  x: z
    .number()
    .int()
    .min(0)
    .max(GRID_COLUMNS - 1),
  y: z.number().int().min(0).max(500),
  w: z.number().int().min(1).max(GRID_COLUMNS),
  h: z.number().int().min(1).max(MAX_ROWS),
});

export const widgetInputSchema = z
  .object({
    id: z.string().max(64).optional(),
    metricKey: z.string().min(1).max(64),
    title: z.string().trim().max(120).nullable().optional(),
    position: positionSchema,
    config: widgetConfigSchema.default({}),
  })
  .superRefine((widget, ctx) => {
    const entry = getCatalogEntry(widget.metricKey);
    if (!entry) {
      ctx.addIssue({
        code: 'custom',
        message: `Unknown metric "${widget.metricKey}"`,
        path: ['metricKey'],
      });
      return;
    }
    if (widget.config.viz && !vizAllowed(entry, widget.config.viz)) {
      ctx.addIssue({
        code: 'custom',
        message: `"${widget.config.viz}" cannot show ${entry.label}`,
        path: ['config', 'viz'],
      });
    }
    if (widget.position.x + widget.position.w > GRID_COLUMNS) {
      ctx.addIssue({
        code: 'custom',
        message: 'Widget is wider than the grid',
        path: ['position'],
      });
    }
  });

export type WidgetInput = z.infer<typeof widgetInputSchema>;

export const dashboardConfigSchema = z
  .object({
    /** Analytics query string for the dashboard-wide filters. */
    filters: z.string().max(2000).optional(),
    refreshSeconds: z.number().int().min(0).max(3600).optional(),
    metricsVersion: z.number().int().optional(),
    /** Set once the viewer has dismissed the "definitions updated" note. */
    migrationNoticeSeen: z.boolean().optional(),
  })
  .strip();

export type DashboardConfig = z.infer<typeof dashboardConfigSchema>;

/** A widget as the viewer renders it. */
export type DashboardWidgetView = {
  id: string;
  metricKey: string;
  title: string | null;
  position: GridPosition;
  config: WidgetConfig;
};

type StoredWidget = {
  id: string;
  metricKey: string;
  widgetType?: string | null;
  title: string | null;
  position: unknown;
  config: unknown;
};

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function int(value: unknown, fallback: number) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.round(n) : fallback;
}

/**
 * A stored widget as the viewer renders it: catalog id (old API keys map to their catalog
 * metric), a position clamped to the grid and a validated config. Returns null for a widget
 * whose metric no longer exists. Stored data was moved onto the catalog by the
 * 20261216100000_report_catalog_widgets migration; this only guards what clients send later.
 */
export function normalizeWidget(stored: StoredWidget): DashboardWidgetView | null {
  const rawConfig = asRecord(stored.config);
  const resolved = resolveMetricKey(stored.metricKey, rawConfig);
  if (!resolved) return null;
  const { entry } = resolved;
  const raw = asRecord(stored.position);
  const w = Math.min(GRID_COLUMNS, Math.max(1, int(raw.w, entry.size.w)));
  const h = Math.min(MAX_ROWS, Math.max(1, int(raw.h, entry.size.h)));
  const x = Math.min(GRID_COLUMNS - w, Math.max(0, int(raw.x, 0)));
  const y = Math.max(0, int(raw.y, 0));

  const parsed = widgetConfigSchema.safeParse(rawConfig);
  const config: WidgetConfig = parsed.success ? parsed.data : {};
  const viz = config.viz && vizAllowed(entry, config.viz) ? config.viz : resolved.viz;
  if (viz) config.viz = viz;
  else delete config.viz;

  return {
    id: stored.id,
    metricKey: entry.id,
    title: stored.title?.trim() || null,
    position: { x, y, w, h },
    config,
  };
}

export function readDashboardConfig(config: unknown): DashboardConfig {
  const parsed = dashboardConfigSchema.safeParse(asRecord(config));
  return parsed.success ? parsed.data : {};
}

export function widgetViz(widget: Pick<DashboardWidgetView, 'metricKey' | 'config'>): ReportViz {
  const entry = getCatalogEntry(widget.metricKey);
  if (!entry) return 'number';
  return widget.config.viz && vizAllowed(entry, widget.config.viz)
    ? widget.config.viz
    : defaultViz(entry);
}

export function widgetTitle(widget: Pick<DashboardWidgetView, 'metricKey' | 'title'>): string {
  return widget.title || getCatalogEntry(widget.metricKey)?.label || 'Widget';
}

/**
 * Places a new widget of size w×h at the first free spot, scanning rows top to bottom.
 */
export function firstFreeSpot(
  placed: readonly { position: GridPosition }[],
  w: number,
  h: number
): GridPosition {
  const width = Math.min(GRID_COLUMNS, w);
  const taken = (x: number, y: number) =>
    placed.some(
      ({ position: p }) => x < p.x + p.w && x + width > p.x && y < p.y + p.h && y + h > p.y
    );
  for (let y = 0; y < 1000; y += 1) {
    for (let x = 0; x + width <= GRID_COLUMNS; x += 1) {
      if (!taken(x, y)) return { x, y, w: width, h };
    }
  }
  return { x: 0, y: 1000, w: width, h };
}

/**
 * Removes overlaps after a move or resize: widgets are settled in reading order and each
 * one is pushed down until it no longer overlaps anything placed before it, then the
 * whole layout floats up into empty rows (like a newspaper column).
 */
export function compactLayout<T extends { id: string; position: GridPosition }>(
  widgets: readonly T[],
  pinnedId?: string
): T[] {
  const order = [...widgets].sort((a, b) => {
    if (a.id === pinnedId) return -1;
    if (b.id === pinnedId) return 1;
    return a.position.y - b.position.y || a.position.x - b.position.x;
  });
  const settled: T[] = [];
  const overlaps = (p: GridPosition) =>
    settled.some(
      ({ position: q }) => p.x < q.x + q.w && p.x + p.w > q.x && p.y < q.y + q.h && p.y + p.h > q.y
    );
  for (const widget of order) {
    const w = Math.min(GRID_COLUMNS, Math.max(1, widget.position.w));
    const position = {
      ...widget.position,
      w,
      x: Math.min(GRID_COLUMNS - w, Math.max(0, widget.position.x)),
      y: widget.id === pinnedId ? widget.position.y : 0,
    };
    if (widget.id !== pinnedId) {
      while (overlaps(position)) position.y += 1;
    }
    settled.push({ ...widget, position });
  }
  return settled.sort((a, b) => a.position.y - b.position.y || a.position.x - b.position.x);
}

// ---------------------------------------------------------------- widget data

export type NumberData = {
  kind: 'number';
  value: number | null;
  previous?: number | null;
  /** Recent values for a sparkline, oldest first. */
  spark?: Array<number | null>;
  /** Shown under the value, e.g. "3 of 12 services". */
  caption?: string;
  /** Which services moved the number (daily rollups); only when it agrees with the delta. */
  why?: {
    metric: 'incidents' | 'mtta' | 'mttr';
    line: string;
    windowDays: number;
    teamId?: string;
  };
  /** Incident count only: services far above their own weekly norm this week (statistical, no AI). */
  unusual?: string;
};

export type SeriesData = {
  kind: 'series';
  bucket: AnalyticsBucket;
  series: Array<{ key: string; label: string; previous?: boolean }>;
  points: Array<{ bucket: string; values: Record<string, number | null> }>;
};

export type BreakdownData = {
  kind: 'breakdown';
  items: Array<{ key: string | null; label: string; value: number; previous?: number | null }>;
};

export type TableColumn = { key: string; label: string; unit?: ReportUnit | 'text' };

export type TableData = {
  kind: 'table';
  columns: TableColumn[];
  rows: Array<{
    id: string;
    href?: string;
    cells: Record<string, string | number | null>;
  }>;
  truncated?: boolean;
};

export type HeatmapData = { kind: 'heatmap'; counts: number[][]; max: number };

export type NoteData = { kind: 'note' };

export type WidgetData =
  NumberData | SeriesData | BreakdownData | TableData | HeatmapData | NoteData;

export type WidgetResult =
  | {
      ok: true;
      data: WidgetData;
      unit: ReportUnit;
      /** When the numbers were computed (ISO). */
      asOf: string;
      /** Set when the metric used a different period than the dashboard asked for. */
      windowNote?: string;
      currency?: string;
    }
  | { ok: false; error: string; code: 'forbidden' | 'unknown_metric' | 'failed' };

/**
 * Dashboard filters with the widget's own filters laid over them (widget keys win). A widget
 * that sets its own period replaces the dashboard's period entirely.
 */
/** Labels for the period presets a widget or dashboard can use. */
export const WIDGET_PERIOD_LABELS: ReadonlyMap<string, string> = new Map([
  ['24h', 'Last 24 hours'],
  ['7d', 'Last 7 days'],
  ['30d', 'Last 30 days'],
  ['90d', 'Last 90 days'],
  ['180d', 'Last 6 months'],
  ['365d', 'Last year'],
  ['730d', 'Last 2 years'],
  ['1095d', 'Last 3 years'],
]);

/** "Last 7 days" for a range preset; unknown values are shown as given. */
export function periodLabel(range: string): string {
  return WIDGET_PERIOD_LABELS.get(range) ?? range;
}

/**
 * The period a filter string actually resolves to, normalised exactly as the resolver does
 * (legacy `range=30`, `window=`, invalid values and half-set custom dates fall back the same way).
 */
export function filtersPeriodLabel(query: string): string {
  const params = parseAnalyticsParams(new URLSearchParams(query));
  if (params.range === 'custom' && params.from && params.to) {
    const day = (date: Date) => date.toISOString().slice(0, 10);
    // `to` is exclusive; show the inclusive last day the person picked.
    return `${day(params.from)} – ${day(new Date(params.to.getTime() - 86_400_000))}`;
  }
  return periodLabel(params.range);
}

/** The widget's own period ("Last 7 days"), or null when it follows the dashboard. */
export function widgetPeriodLabel(config: WidgetConfig): string | null {
  const own = new URLSearchParams(config.filters ?? '');
  const setsPeriod = ['range', 'window', 'from', 'to'].some(key => own.has(key));
  return setsPeriod ? filtersPeriodLabel(own.toString()) : null;
}

export function mergeFilterQuery(dashboardQuery: string, widgetQuery?: string): string {
  if (!widgetQuery) return dashboardQuery;
  const merged = new URLSearchParams(dashboardQuery);
  const override = new URLSearchParams(widgetQuery);
  const keys = new Set(override.keys());
  // Any period key in the widget (including legacy `window=`) replaces every period key from the
  // dashboard; otherwise `range` would win over the widget's `window` when the params are parsed.
  const PERIOD_KEYS = ['range', 'window', 'from', 'to'];
  if (PERIOD_KEYS.some(key => keys.has(key))) for (const key of PERIOD_KEYS) keys.add(key);
  for (const key of keys) {
    merged.delete(key);
    for (const value of override.getAll(key)) merged.append(key, value);
  }
  return merged.toString();
}
