import { downtimeIntervals } from '@/lib/uptime';
import { intervalDurationMs } from '@/lib/metrics/domain/interval';

/** Pure SLO maths for business services: severity-weighted downtime and the error budget. */

export const SLO_WINDOW_DAYS = [7, 30, 90] as const;
export type BurnState = 'OK' | 'AT_RISK' | 'BREACHED';
type Interval = { start: number; end: number };
type Bounds = { from: number; to: number };

/** Share of a minute that counts as downtime per incident urgency (DEGRADED/PARTIAL/MAJOR). */
export const URGENCY_DOWNTIME_WEIGHT = { LOW: 0.25, MEDIUM: 0.5, HIGH: 1 } as const;

/**
 * Milliseconds of `intervals` inside `bounds` once overlaps count once and `maintenance` is taken out.
 * Delegates to the shared outage rule in lib/uptime.ts.
 */
export function outageMs(
  intervals: readonly Interval[],
  { from, to }: Bounds,
  maintenance: readonly Interval[] = []
): number {
  const toWindow = (i: Interval) => ({ start: new Date(i.start), end: new Date(i.end) });
  return intervalDurationMs(
    downtimeIntervals({
      period: { start: new Date(from), end: new Date(to) },
      incidents: intervals.map(i => ({
        createdAt: new Date(i.start),
        resolvedAt: new Date(i.end),
      })),
      maintenanceWindows: maintenance.map(toWindow),
    })
  );
}

/**
 * Severity-weighted downtime with planned maintenance removed. Overlaps take the heaviest weight:
 * with levels 0.25 < 0.5 < 1 the weighted sum is the union at each level times the weight step.
 * Returns the downtime and the denominator, both in ms. The denominator is the whole window, as in
 * lib/uptime.ts: maintenance is not downtime but it does not shorten the period either.
 */
export function weightedDowntime(
  impacts: ReadonlyArray<Interval & { weight: number }>,
  maintenance: readonly Interval[],
  bounds: Bounds
): { downtimeMs: number; windowMs: number } {
  const levels = [...new Set(impacts.map(i => i.weight))].sort((a, b) => a - b);
  let downtimeMs = 0;
  let previous = 0;
  for (const level of levels) {
    const active = impacts.filter(i => i.weight >= level);
    downtimeMs += (level - previous) * outageMs(active, bounds, maintenance);
    previous = level;
  }
  return { downtimeMs, windowMs: Math.max(bounds.to - bounds.from, 0) };
}

export type ErrorBudget = {
  allowedMinutes: number;
  consumedMinutes: number;
  /** Can go negative once breached. */
  remainingPercent: number;
  burnState: BurnState;
};

/** Below this share of the budget left the service is AT_RISK. */
export const AT_RISK_REMAINING_PERCENT = 25;

export function computeErrorBudget(input: {
  targetPercent: number;
  windowDays: number;
  downtimeMinutes: number;
  /** Measured window in minutes when it is not windowDays (e.g. a window still running). */
  windowMinutes?: number;
}): ErrorBudget {
  const allowedMinutes =
    (input.windowMinutes ?? input.windowDays * 24 * 60) * (1 - input.targetPercent / 100);
  const consumedMinutes = Math.max(input.downtimeMinutes, 0);
  const remainingPercent =
    allowedMinutes > 0
      ? (1 - consumedMinutes / allowedMinutes) * 100
      : consumedMinutes > 0
        ? -100
        : 100;
  return {
    allowedMinutes,
    consumedMinutes,
    remainingPercent,
    burnState:
      remainingPercent <= 0
        ? 'BREACHED'
        : remainingPercent < AT_RISK_REMAINING_PERCENT
          ? 'AT_RISK'
          : 'OK',
  };
}

/**
 * Days until the error budget is used up if downtime keeps coming at the window's average rate.
 * Null when nothing is burning, the budget is already spent, or it would last past the window
 * (in a rolling window older downtime drops out, so a longer forecast says nothing useful).
 */
export function forecastBudgetExhaustion(input: {
  allowedMinutes: number;
  consumedMinutes: number;
  windowDays: number;
}): number | null {
  const remaining = input.allowedMinutes - input.consumedMinutes;
  const perDay = input.consumedMinutes / input.windowDays;
  if (!(perDay > 0) || !(remaining > 0)) return null;
  const days = remaining / perDay;
  return days < input.windowDays ? days : null;
}

/** "At the current rate the error budget runs out in about N days", or null without a forecast. */
export function budgetForecastText(days: number | null): string | null {
  if (days === null) return null;
  const when =
    days < 1
      ? 'less than a day'
      : `about ${Math.round(days)} day${Math.round(days) === 1 ? '' : 's'}`;
  return `At the current rate the error budget runs out in ${when}.`;
}
