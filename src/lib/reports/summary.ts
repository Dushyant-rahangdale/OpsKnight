import { DEFAULT_ANALYTICS_RANGE } from '@/lib/analytics/params';
import { describeDelta } from '@/components/analytics/format';
import { formatReportValue } from '@/components/reports/widgets/format';
import { getCatalogEntry } from './catalog';
import {
  periodLabel,
  widgetPeriodLabel,
  widgetTitle,
  type DashboardWidgetView,
  type TableData,
  type WidgetData,
  type WidgetResult,
} from './dashboard-model';

/**
 * Plain renderings of a resolved dashboard: headline numbers, top rows of each table or
 * breakdown, and a CSV of everything. Shared by scheduled email, chat posts, the CSV download
 * and the print page so they all say the same thing.
 */

export type SummaryKpi = {
  label: string;
  value: string;
  hint?: string;
  delta?: {
    text: string;
    direction: 'up' | 'down' | 'flat';
    tone: 'good' | 'bad' | 'neutral';
  } | null;
};

export type SummarySection = {
  title: string;
  columns: Array<{ label: string; align?: 'left' | 'right' }>;
  rows: string[][];
};

export type DashboardSummary = {
  kpis: SummaryKpi[];
  sections: SummarySection[];
  skipped: string[];
};

const SECTION_ROWS = 5;

function tableOf(data: WidgetData, unit: string): TableData | null {
  if (data.kind === 'table') return data;
  if (data.kind === 'breakdown') {
    return {
      kind: 'table',
      columns: [
        { key: 'label', label: 'Name', unit: 'text' },
        { key: 'value', label: 'Value', unit: unit as never },
      ],
      rows: [...data.items]
        .sort((a, b) => b.value - a.value)
        .map((item, index) => ({
          id: `${index}`,
          cells: { label: item.label, value: item.value },
        })),
    };
  }
  if (data.kind === 'series') {
    return {
      kind: 'table',
      columns: [
        { key: 'bucket', label: 'Period', unit: 'text' },
        ...data.series.map(series => ({
          key: series.key,
          label: series.label,
          unit: unit as never,
        })),
      ],
      rows: data.points.map(point => ({
        id: point.bucket,
        cells: {
          bucket: point.bucket.slice(0, 16).replace('T00:00', '').replace('T', ' '),
          ...point.values,
        },
      })),
    };
  }
  return null;
}

export function summarizeDashboard(
  widgets: readonly DashboardWidgetView[],
  results: Record<string, WidgetResult>
): DashboardSummary {
  const kpis: SummaryKpi[] = [];
  const sections: SummarySection[] = [];
  const skipped: string[] = [];
  for (const widget of widgets) {
    const entry = getCatalogEntry(widget.metricKey);
    const result = results[widget.id];
    if (!entry || entry.shape === 'note') continue;
    const title = widgetTitle(widget);
    if (!result?.ok) {
      skipped.push(title);
      continue;
    }
    const { data } = result;
    if (data.kind === 'number') {
      const delta =
        data.previous === undefined
          ? null
          : describeDelta(
              data.value,
              data.previous ?? null,
              entry.unit === 'currency' ? 'count' : entry.unit,
              entry.better
            );
      kpis.push({
        label: title,
        value: formatReportValue(data.value, entry.unit, result.currency),
        hint: data.caption,
        delta: delta
          ? { text: delta.label.replace(/^[+−]/, ''), direction: delta.direction, tone: delta.tone }
          : null,
      });
      continue;
    }
    // Series are long and read better on the dashboard; only the latest periods go in a summary.
    const table = tableOf(data, entry.unit);
    if (!table || !table.rows.length) continue;
    const rows =
      data.kind === 'series' ? table.rows.slice(-SECTION_ROWS) : table.rows.slice(0, SECTION_ROWS);
    sections.push({
      title,
      columns: table.columns.map((column, index) => ({
        label: column.label,
        align: index === 0 || column.unit === 'text' ? 'left' : 'right',
      })),
      rows: rows.map(row =>
        table.columns.map(column =>
          formatReportValue(row.cells[column.key] ?? null, column.unit, result.currency)
        )
      ),
    });
  }
  return { kpis, sections, skipped };
}

/** One-message plain text for chat: numbers first, then the first row of each table. */
export function summaryText(summary: DashboardSummary): string {
  const lines = summary.kpis.map(
    kpi =>
      `• ${kpi.label}: ${kpi.value}${kpi.delta ? ` (${kpi.delta.direction === 'up' ? '▲' : kpi.delta.direction === 'down' ? '▼' : '–'} ${kpi.delta.text})` : ''}`
  );
  for (const section of summary.sections.slice(0, 4)) {
    const top = section.rows[0];
    if (top) lines.push(`• ${section.title}: ${top.filter(Boolean).slice(0, 3).join(' · ')}`);
  }
  return lines.slice(0, 16).join('\n') || 'No numbers to report for this period.';
}

function csvCell(value: unknown): string {
  const text = value === null || value === undefined ? '' : String(value);
  // Neutralise spreadsheet formulas (CSV injection) and quote when needed.
  // eslint-disable-next-line security/detect-unsafe-regex -- anchored, no nested quantifiers; linear time
  const numeric = /^-?\d+(\.\d+)?(e[+-]?\d+)?$/i.test(text);
  const safe = !numeric && /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** Every widget as raw values (not formatted), one block per widget. */
export function dashboardCsv(
  name: string,
  widgets: readonly DashboardWidgetView[],
  results: Record<string, WidgetResult | undefined>,
  filters: string
): string {
  const query = new URLSearchParams(filters);
  const range = query.get('range');
  const from = query.get('from');
  const to = query.get('to');
  for (const key of ['range', 'from', 'to', 'compare']) query.delete(key);
  const period = range
    ? periodLabel(range)
    : from || to
      ? `${from ?? '…'} – ${to ?? 'today'}`
      : periodLabel(DEFAULT_ANALYTICS_RANGE);
  const lines: string[][] = [
    [name],
    ['Period', period],
    ['Filters', query.toString() || 'none'],
    ['Exported', new Date().toISOString()],
    [],
  ];
  for (const widget of widgets) {
    const entry = getCatalogEntry(widget.metricKey);
    const result = results[widget.id];
    if (!entry || entry.shape === 'note') continue;
    const ownPeriod = widgetPeriodLabel(widget.config);
    lines.push([
      widgetTitle(widget),
      `unit: ${entry.unit}`,
      ...(ownPeriod ? [`period: ${ownPeriod}`] : []),
    ]);
    if (!result?.ok) {
      lines.push(['Not available', result && !result.ok ? result.error : 'Not loaded']);
    } else if (result.data.kind === 'number') {
      lines.push(['value', 'previous']);
      lines.push([String(result.data.value ?? ''), String(result.data.previous ?? '')]);
    } else if (result.data.kind === 'heatmap') {
      lines.push(['day', ...Array.from({ length: 24 }, (_, hour) => String(hour))]);
      ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].forEach((day, index) =>
        lines.push([
          day,
          // eslint-disable-next-line security/detect-object-injection -- numeric weekday index
          ...(result.data.kind === 'heatmap' ? (result.data.counts[index] ?? []) : []).map(String),
        ])
      );
    } else {
      const table = tableOf(result.data, entry.unit);
      if (table) {
        lines.push(table.columns.map(column => column.label));
        for (const row of table.rows) {
          lines.push(table.columns.map(column => String(row.cells[column.key] ?? '')));
        }
      }
    }
    lines.push([]);
  }
  return lines.map(row => row.map(csvCell).join(',')).join('\r\n');
}
