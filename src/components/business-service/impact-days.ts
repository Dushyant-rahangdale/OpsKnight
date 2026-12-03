import type { ImpactTimelineEntry, TimeWindow } from '@/lib/business-services/contract';

const DAY = 86_400_000;

/**
 * Minutes of (non-excluded) impact per day, oldest first; overlaps in a day count once. With `weightOf`, each
 * minute counts at the highest weight active then, as the error budget does (e.g. LOW urgency at 0.25).
 */
export function dailyImpactMinutes(
  entries: readonly ImpactTimelineEntry[],
  window: TimeWindow,
  now: Date = window.to,
  weightOf: (entry: ImpactTimelineEntry) => number = () => 1
): number[] {
  const days = Math.max(1, Math.round((window.to.getTime() - window.from.getTime()) / DAY));
  const start = window.to.getTime() - days * DAY;
  const counted = entries.filter(entry => !entry.excluded);
  const levels = [...new Set(counted.map(weightOf))].sort((a, b) => a - b);
  return Array.from({ length: days }, (_, day) => {
    const from = start + day * DAY;
    const to = from + DAY;
    const unionMs = (rows: readonly ImpactTimelineEntry[]) => {
      const clipped = rows
        .map(entry => [
          Math.max(entry.startedAt.getTime(), from),
          Math.min((entry.endedAt ?? now).getTime(), to),
        ])
        .filter(([a, b]) => b > a)
        .sort((a, b) => a[0] - b[0]);
      let total = 0;
      let end = from;
      for (const [a, b] of clipped) {
        if (b <= end) continue;
        total += b - Math.max(a, end);
        end = b;
      }
      return total;
    };
    // Stack the levels: time under any impact at the lowest weight, plus the extra for higher ones.
    let total = 0;
    let previous = 0;
    for (const level of levels) {
      total += (level - previous) * unionMs(counted.filter(entry => weightOf(entry) >= level));
      previous = level;
    }
    return total / 60_000;
  });
}
