import {
  DEFAULT_TRIGGERS,
  MATCH_TRIGGERS,
  type Trigger,
  type AutoInvestigationDefinition,
  type AutoInvestigationFacts,
  type AutoInvestigationRule,
  type LabelMatcher,
  type PolicyMode,
  type RuleMatch,
} from './contract';

/** Pure rule evaluation: no database, no clock of its own (the caller passes `now`). */

export type PriorityToken = 'P1' | 'P2' | 'P3' | 'P4' | 'P5' | 'UNSET' | 'OTHER';

/** P1–P5 in any case; null or blank is UNSET; any other string (a legacy scheme) is OTHER. */
export function priorityToken(priority: string | null | undefined): PriorityToken {
  const value = priority?.trim() ?? '';
  if (!value) return 'UNSET';
  const upper = value.toUpperCase();
  return /^P[1-5]$/.test(upper) ? (upper as PriorityToken) : 'OTHER';
}

function inList<T extends string>(
  list: { in?: readonly T[]; notIn?: readonly T[] } | undefined,
  value: T | null
): boolean {
  if (!list) return true;
  if (list.in?.length && (value === null || !list.in.includes(value))) return false;
  if (value !== null && list.notIn?.includes(value)) return false;
  return true;
}

// Patterns are validated by assertSafeRegex when the policy is saved, and only ever run on short values.
function test(pattern: string, value: string | null): boolean {
  if (value === null) return false;
  try {
    // eslint-disable-next-line security/detect-non-literal-regexp -- validated at save time (assertSafeRegex)
    return new RegExp(pattern, 'i').test(value.slice(0, 256));
  } catch {
    return false;
  }
}

function labelMatches(matcher: LabelMatcher, labels: Readonly<Record<string, string>>): boolean {
  const value = Object.prototype.hasOwnProperty.call(labels, matcher.key)
    ? labels[matcher.key]
    : null;
  switch (matcher.op) {
    case 'exists':
      return value !== null;
    case 'absent':
      return value === null;
    case 'eq':
      return value !== null && value.toLowerCase() === (matcher.value ?? '').toLowerCase();
    case 'neq':
      return value === null || value.toLowerCase() !== (matcher.value ?? '').toLowerCase();
    case 'in':
      return (
        value !== null &&
        (matcher.values ?? []).some(candidate => candidate.toLowerCase() === value.toLowerCase())
      );
    case 'regex':
      return test(matcher.value ?? '', value);
  }
}

/** Minutes since local midnight and the local weekday in `timeZone`. */
function localClock(now: Date, timeZone: string): { day: number; minutes: number } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const get = (type: string) => parts.find(part => part.type === type)?.value ?? '';
  const day = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(get('weekday'));
  return { day, minutes: Number(get('hour')) * 60 + Number(get('minute')) };
}

const toMinutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

export function inTimeWindow(
  window: Pick<NonNullable<RuleMatch['time']>, 'timezone' | 'from' | 'to' | 'when'> & {
    days?: number[];
  },
  now: Date
): boolean {
  let clock: { day: number; minutes: number };
  try {
    clock = localClock(now, window.timezone);
  } catch {
    return false;
  }
  const from = toMinutes(window.from);
  const to = toMinutes(window.to);
  // A window like 22:00–06:00 wraps midnight.
  const inHours =
    from <= to
      ? clock.minutes >= from && clock.minutes <= to
      : clock.minutes >= from || clock.minutes <= to;
  const inDays = !window.days?.length || window.days.includes(clock.day);
  const inside = inHours && inDays;
  return window.when === 'INSIDE' ? inside : !inside;
}

/** Whether one rule's match holds for these facts. Omitted fields match anything, except the safe defaults. */
export function matchesRule(match: RuleMatch, facts: AutoInvestigationFacts, now: Date): boolean {
  if (!(match.triggers ?? DEFAULT_TRIGGERS).includes(facts.trigger)) return false;
  if (!inList(match.urgency, facts.urgency)) return false;
  if (match.priority) {
    if (!inList(match.priority, priorityToken(facts.priority))) return false;
    if (match.priority.pattern && !test(match.priority.pattern, facts.priority)) return false;
  }
  if (match.severity) {
    if (!inList(match.severity, facts.severity)) return false;
    if (match.severity.raw && !test(match.severity.raw, facts.rawSeverity)) return false;
  }
  if (!inList(match.source, facts.source)) return false;
  if (!inList(match.services, facts.serviceId)) return false;
  if (match.businessServices) {
    const ids = facts.businessServiceIds ?? [];
    if (
      match.businessServices.in?.length &&
      !ids.some(id => match.businessServices!.in!.includes(id))
    )
      return false;
    if (ids.some(id => match.businessServices!.notIn?.includes(id))) return false;
  }
  if (!inList(match.teams, facts.teamId)) return false;
  if (!inList(match.environments, facts.environment)) return false;
  if (match.labels?.some(matcher => !labelMatches(matcher, facts.labels))) return false;
  // Safe defaults: storm children ride on their parent, maintenance is quiet. Visibility (PUBLIC/PRIVATE) is
  // status-page only, so every incident matches unless a rule narrows it explicitly.
  if (!inList(match.storm ?? { notIn: ['CHILD'] }, facts.storm)) return false;
  const maintenance = match.maintenance ?? 'SKIP';
  if (maintenance === 'SKIP' && facts.inMaintenance) return false;
  if (maintenance === 'ONLY' && !facts.inMaintenance) return false;
  if (!inList(match.visibility, facts.visibility)) return false;
  if (match.time && !inTimeWindow(match.time, now)) return false;
  return true;
}

export interface PolicyLink {
  id: string | null;
  scopeKey: string;
  mode: PolicyMode;
  inheritParent: boolean;
  revision: number;
  definition: AutoInvestigationDefinition;
}

export type Selection =
  | { kind: 'rule'; policy: PolicyLink; rule: AutoInvestigationRule }
  /** A policy in the chain is OFF (or nothing matched and it does not inherit): no investigation. */
  | { kind: 'none'; policy: PolicyLink | null; reason: 'OFF' | 'NO_MATCH' };

/**
 * First match wins, most specific scope first (service, then team, then workspace). A scope whose policy is OFF
 * stops the walk; a scope with no matching rule hands over to its parent only when it inherits.
 */
export function selectRule(
  chain: readonly PolicyLink[],
  facts: AutoInvestigationFacts,
  now: Date
): Selection {
  let last: PolicyLink | null = null;
  for (const policy of chain) {
    last = policy;
    if (policy.mode === 'OFF') return { kind: 'none', policy, reason: 'OFF' };
    const rule = policy.definition.rules.find(
      candidate => candidate.enabled && matchesRule(candidate.match, facts, now)
    );
    if (rule) return { kind: 'rule', policy, rule };
    if (!policy.inheritParent) break;
  }
  return { kind: 'none', policy: last, reason: 'NO_MATCH' };
}

/** The scope keys that can govern an incident, most specific first. */
export function scopeChain(serviceId: string, teamId: string | null): string[] {
  return [`SERVICE:${serviceId}`, ...(teamId ? [`TEAM:${teamId}`] : []), 'WORKSPACE'];
}

const URGENCY_RANK = { LOW: 0, MEDIUM: 1, HIGH: 2 } as const;
const PRIORITY_RANK: Readonly<Record<PriorityToken, number>> = {
  P1: 1,
  P2: 2,
  P3: 3,
  P4: 4,
  P5: 5,
  OTHER: 6,
  UNSET: 7,
};
const MATCHABLE: ReadonlySet<string> = new Set(MATCH_TRIGGERS);

/**
 * What is new about an incident since its last decision: CREATED (none yet), a retry of a failed or abandoned
 * run, REOPENED, URGENCY_RAISED, PRIORITY_RAISED, CHANGED (lowered or otherwise changed: only the baseline is
 * recorded) or null (nothing).
 */
export function classificationTrigger(
  incident: { urgency: keyof typeof URGENCY_RANK; priority: string | null },
  previous: {
    urgency: string;
    priority: string | null;
    trigger: string;
    outcome: string;
    createdAt: Date;
  } | null,
  reopened: boolean,
  now: Date,
  options: { abandonedAfterMs: number; linkedRecoveryDue?: boolean }
): Trigger | 'CHANGED' | null {
  if (!previous) return 'CREATED';
  // A run that failed, was abandoned mid-way, or waited on a correlated run that never produced a brief is retried.
  const abandoned =
    previous.outcome === 'RUNNING' &&
    now.getTime() - previous.createdAt.getTime() > options.abandonedAfterMs;
  if (options.linkedRecoveryDue) {
    return MATCHABLE.has(previous.trigger) ? (previous.trigger as Trigger) : 'CREATED';
  }
  if (
    (previous.outcome === 'FAILED' || previous.outcome === 'ABANDONED' || abandoned) &&
    MATCHABLE.has(previous.trigger)
  )
    return previous.trigger as Trigger;
  if (reopened) return 'REOPENED';
  const before = URGENCY_RANK[previous.urgency as keyof typeof URGENCY_RANK] ?? 0;
  if (URGENCY_RANK[incident.urgency] > before) return 'URGENCY_RAISED';
  if (
    PRIORITY_RANK[priorityToken(incident.priority)] <
    PRIORITY_RANK[priorityToken(previous.priority)]
  )
    return 'PRIORITY_RAISED';
  // Lowered or otherwise changed: nothing to run, but the decision records the new baseline.
  if (
    incident.urgency !== previous.urgency ||
    (incident.priority ?? null) !== (previous.priority ?? null)
  )
    return 'CHANGED';
  return null;
}
