import { formatMetric } from '@/components/analytics/format';
import type { ReportUnit } from '@/lib/reports/catalog';

/** Formats any report value, including money (stored as cents). */
export function formatReportValue(
  value: number | string | null | undefined,
  unit: ReportUnit | 'text' | undefined,
  currency = 'USD'
): string {
  if (typeof value === 'string') return value;
  if (unit === 'text' || unit === undefined) {
    return value === null || value === undefined ? '—' : String(value);
  }
  if (unit === 'currency') {
    if (value === null || value === undefined || !Number.isFinite(value)) return '—';
    try {
      return new Intl.NumberFormat('en-US', {
        style: 'currency',
        currency: currency || 'USD',
        notation: Math.abs(value) >= 10_000_000 ? 'compact' : 'standard',
        maximumFractionDigits: Math.abs(value) >= 100_000 ? 0 : 2,
      }).format(value / 100);
    } catch {
      return `${(value / 100).toFixed(0)} ${currency}`;
    }
  }
  if (unit === 'hours' && typeof value === 'number' && value > 0 && value < 10) {
    return `${value.toFixed(1)}h`;
  }
  return formatMetric(value ?? null, unit);
}

/** Compact axis tick for a unit. */
export function formatTick(value: number, unit: ReportUnit): string {
  if (unit === 'duration' || unit === 'percent' || unit === 'currency' || unit === 'hours') {
    return formatReportValue(value, unit);
  }
  return new Intl.NumberFormat('en-US', { notation: 'compact' }).format(value);
}
