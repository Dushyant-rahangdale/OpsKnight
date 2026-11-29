import { downtimeMinutesBetween, type OutageIncident } from '@/lib/uptime';
import { objectiveBudgetMinutes } from './burn';

/**
 * Error-budget forecast for an availability objective: what is left of the budget over the objective's window
 * and how many days it lasts at the burn of the last seven days. Deterministic; downtime is the shared rule
 * in lib/uptime.ts (merged outage intervals, planned maintenance removed), as in `burn.ts`.
 */

export const FORECAST_BURN_DAYS = 7;
export const FORECAST_TOP_INCIDENTS = 5;
const DAY_MS = 86_400_000;
const round1 = (value: number) => Math.round(value * 10) / 10;

export interface BudgetForecast {
  windowDays: number;
  budgetMinutes: number;
  consumedMinutes: number;
  remainingMinutes: number;
  /** Downtime minutes per day over the last FORECAST_BURN_DAYS. */
  burnPerDay: number;
  /** Days until the budget runs out at that burn; null when not burning, 0 when already spent. */
  daysLeft: number | null;
  /** Incidents with the most downtime inside the window (overlaps count for each), largest first. */
  topIncidents: Array<{ incidentId: string; minutes: number }>;
}

export type ForecastMaintenanceWindow =
  { start: Date; end: Date } | { startsAt: Date; endsAt: Date };

function normalizeMaintenance(w: ForecastMaintenanceWindow): { start: Date; end: Date } {
  if ('startsAt' in w) {
    return { start: w.startsAt, end: w.endsAt };
  }
  return { start: w.start, end: w.end };
}

export function forecastErrorBudget(
  objective: { target: number; windowType: string; windowValue: number | null },
  incidents: ReadonlyArray<OutageIncident & { id: string }>,
  now: Date,
  context:
    | {
        createdAt?: Date | null;
        maintenanceWindows?: ReadonlyArray<ForecastMaintenanceWindow>;
      }
    | ReadonlyArray<ForecastMaintenanceWindow> = {}
): BudgetForecast | null {
  const budgetMinutes = objectiveBudgetMinutes(
    objective.target,
    objective.windowType,
    objective.windowValue
  );
  if (!budgetMinutes) return null;
  // A 0% target makes the whole window the budget: the window length in minutes.
  const windowDays = objectiveBudgetMinutes(0, objective.windowType, objective.windowValue)! / 1440;
  const end = now.getTime();
  const windowStart = end - windowDays * DAY_MS;

  const isWindowList = (
    c:
      | {
          createdAt?: Date | null;
          maintenanceWindows?: ReadonlyArray<ForecastMaintenanceWindow>;
        }
      | ReadonlyArray<ForecastMaintenanceWindow>
  ): c is ReadonlyArray<ForecastMaintenanceWindow> => Array.isArray(c);

  const rawWindows = isWindowList(context) ? context : (context.maintenanceWindows ?? []);
  const createdAt = isWindowList(context) ? undefined : context.createdAt;
  const maintenanceWindows = rawWindows.map(normalizeMaintenance);

  const downtime = (list: readonly OutageIncident[], from: number) =>
    downtimeMinutesBetween({
      createdAt,
      incidents: list,
      maintenanceWindows,
      windowStart: from,
      windowEnd: end,
    });
  const consumedMinutes = round1(downtime(incidents, windowStart));
  const recentDays = Math.min(FORECAST_BURN_DAYS, windowDays);
  const recent = downtime(incidents, end - recentDays * DAY_MS);
  const burnPerDay = round1(recent / recentDays);
  const remainingMinutes = round1(Math.max(0, budgetMinutes - consumedMinutes));
  const topIncidents = incidents
    .map(incident => ({
      incidentId: incident.id,
      minutes: round1(downtime([incident], windowStart)),
    }))
    .filter(item => item.minutes > 0)
    .sort((a, b) => b.minutes - a.minutes || a.incidentId.localeCompare(b.incidentId))
    .slice(0, FORECAST_TOP_INCIDENTS);
  return {
    windowDays,
    budgetMinutes,
    consumedMinutes,
    remainingMinutes,
    burnPerDay,
    daysLeft:
      remainingMinutes === 0 ? 0 : burnPerDay > 0 ? round1(remainingMinutes / burnPerDay) : null,
    topIncidents,
  };
}
