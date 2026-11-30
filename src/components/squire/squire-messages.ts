import {
  AWAITING_ACK_HREF,
  MY_INCIDENTS_HREF,
  SLA_AT_RISK_HREF,
  deriveOnCall,
  maintenanceHref,
  maintenanceLabel,
  type MyIncidentCounts,
  type StatusBarShift,
  type WorkspaceHealth,
} from '@/lib/status-bar';
import type { SquireState } from './OpsKnightSquire';
import { formatQuoteLine, localDayKey, pickDailyQuote } from './squire-quotes';
import { answerReadyLine, formatLead, intro, type Tone } from './squire-voice';

export type SquireNoteTone = 'critical' | 'elevated' | 'info' | 'calm';

/**
 * What Squire brings to the person in his speech bubble on the status bar: a one-time introduction, on-call
 * heads-ups, "your answer is ready", and live patrol bulletins.
 */
export type SquireNote = {
  id: string;
  /** A heading; only the introduction has one. */
  title?: string;
  /** Short category badge on patrol banners (e.g. "SLA Risk", "War Rooms"). */
  tag?: string;
  tone?: SquireNoteTone;
  mood?: SquireState;
  text: string;
  /** Questions offered as one-click buttons; each opens the chat and asks it. */
  asks?: string[];
  /** How long a delivered note stays delivered: forever, this tab, this page, or once per account per day. */
  keep: 'forever' | 'session' | 'page' | 'daily';
  /** Scopes once-a-day quotes per signed-in account and calendar day. */
  accountKey?: string;
  dayKey?: string;
  action?:
    | { label: string; href: string }
    | { label: string; open: true }
    | { label: string; ask: string; href?: string; hrefLabel?: string };
  dismissLabel: string;
};

export type SquireBulletin = Omit<SquireNote, 'keep' | 'dismissLabel'> & {
  tag: string;
  tone: SquireNoteTone;
  mood: SquireState;
};

/** A heads-up before a shift starts, and before a real handoff (not the lookahead limit). */
export const ON_CALL_LEAD_MS = 2 * 60 * 60_000;
export const HANDOFF_LEAD_MS = 30 * 60_000;

export function buildNotes(input: {
  name: string;
  tone: Tone;
  shifts: readonly StatusBarShift[];
  now: number;
  /** Set while an answer finished with the panel closed; a new number per answer. */
  answerReady: number | null;
  /** When set, includes one uplifting quote per account per local calendar day. */
  accountId?: string | null;
  timeZone?: string | null;
}): SquireNote[] {
  const notes: SquireNote[] = [
    { id: 'intro', ...intro(input.name), keep: 'forever', dismissLabel: 'Later' },
  ];
  if (input.answerReady !== null)
    notes.push({
      id: `ready:${input.answerReady}`,
      text: answerReadyLine(input.tone),
      keep: 'page',
      action: { label: 'Read it', open: true },
      dismissLabel: 'Later',
    });
  const state = deriveOnCall(input.shifts, input.now);
  const crisp = input.tone === 'crisp';
  if (state?.kind === 'off') {
    const lead = Date.parse(state.next) - input.now;
    if (lead > 0 && lead <= ON_CALL_LEAD_MS)
      notes.push({
        id: `on-call:${state.scheduleId}:${state.next}`,
        text: crisp
          ? `On call for ${state.scheduleName} in ${formatLead(lead)}.`
          : `Heads up: your ${state.scheduleName} shift starts in ${formatLead(lead)}.`,
        keep: 'session',
        action: { label: 'View schedule', href: `/schedules/${state.scheduleId}` },
        dismissLabel: 'Got it',
      });
  } else if (state?.kind === 'on' && state.until) {
    const lead = Date.parse(state.until) - input.now;
    if (lead > 0 && lead <= HANDOFF_LEAD_MS)
      notes.push({
        id: `handoff:${state.scheduleId}:${state.until}`,
        text: crisp
          ? `Your ${state.scheduleName} shift ends in ${formatLead(lead)}.`
          : `Your ${state.scheduleName} shift ends in ${formatLead(lead)}. Good time to prep the handoff.`,
        keep: 'session',
        action: { label: 'View schedule', href: `/schedules/${state.scheduleId}` },
        dismissLabel: 'Got it',
      });
  }
  if (input.accountId) {
    const dayKey = localDayKey(input.now, input.timeZone);
    const quote = pickDailyQuote(input.accountId, dayKey);
    notes.push({
      id: `daily-quote:${input.accountId}:${dayKey}`,
      tag: 'Daily Spark',
      tone: 'calm',
      mood: 'greeting',
      text: formatQuoteLine(quote),
      keep: 'daily',
      accountKey: input.accountId,
      dayKey,
      dismissLabel: 'Thanks',
    });
  }
  return notes;
}

/** When the next on-call note becomes due, so the clock wakes exactly then instead of polling. */
export function nextNoteAt(shifts: readonly StatusBarShift[], now: number): number | null {
  const moments = shifts.flatMap(shift => [
    Date.parse(shift.start) - ON_CALL_LEAD_MS,
    Date.parse(shift.start),
    ...(shift.endClamped ? [] : [Date.parse(shift.end) - HANDOFF_LEAD_MS, Date.parse(shift.end)]),
  ]);
  const future = moments.filter(at => Number.isFinite(at) && at > now);
  return future.length ? Math.min(...future) : null;
}

const FOREVER_KEY = 'opsknight.squire.delivered';
const SESSION_KEY = 'opsknight.squire.delivered.session';
const DAILY_QUOTE_PREFIX = 'opsknight.squire.dailyQuote:';
const pageDelivered = new Set<string>();

function dailyQuoteStorageKey(accountKey?: string): string {
  return `${DAILY_QUOTE_PREFIX}${accountKey || 'default'}`;
}

function readSet(storage: () => Storage, key: string): Set<string> {
  try {
    const raw = storage().getItem(key);
    return new Set(raw ? (JSON.parse(raw) as string[]) : []);
  } catch {
    return new Set();
  }
}

export function isDelivered(
  note: Pick<SquireNote, 'id' | 'keep' | 'accountKey' | 'dayKey'>
): boolean {
  if (pageDelivered.has(note.id)) return true;
  if (note.keep === 'daily') {
    try {
      return window.localStorage.getItem(dailyQuoteStorageKey(note.accountKey)) === note.dayKey;
    } catch {
      return false;
    }
  }
  if (note.keep === 'forever') return readSet(() => window.localStorage, FOREVER_KEY).has(note.id);
  if (note.keep === 'session')
    return readSet(() => window.sessionStorage, SESSION_KEY).has(note.id);
  return false;
}

// shortcut: delivery is remembered per browser (daily quotes are also scoped per accountId via localStorage).
export function markDelivered(
  note: Pick<SquireNote, 'id' | 'keep' | 'accountKey' | 'dayKey'>
): void {
  pageDelivered.add(note.id);
  if (note.keep === 'page') return;
  if (note.keep === 'daily') {
    if (!note.dayKey) return;
    try {
      window.localStorage.setItem(dailyQuoteStorageKey(note.accountKey), note.dayKey);
    } catch {
      // Storage can be blocked; the quote stays delivered for this page load via pageDelivered.
    }
    return;
  }
  const [storage, key] =
    note.keep === 'forever'
      ? [() => window.localStorage, FOREVER_KEY]
      : [() => window.sessionStorage, SESSION_KEY];
  try {
    // Session notes are per shift, so only the latest few matter.
    const ids = [...readSet(storage, key), note.id].slice(-50);
    storage().setItem(key, JSON.stringify(ids));
  } catch {
    // Storage can be blocked; the note is then remembered for this page only.
  }
}

const PATROL_MUTE_KEY = 'opsknight.squire.patrolMutedUntil';
export const PATROL_MUTE_HOURS = 4;
export const DEFAULT_QUICK_PROMPTS = [
  'What is on fire?',
  'Who is on call?',
  'Catch me up',
] as const;

export function patrolMutedUntil(): number {
  try {
    const raw = window.localStorage.getItem(PATROL_MUTE_KEY);
    const parsed = raw ? Number(raw) : 0;
    return Number.isFinite(parsed) ? parsed : 0;
  } catch {
    return 0;
  }
}

export function isPatrolMuted(now = Date.now()): boolean {
  return patrolMutedUntil() > now;
}

export function mutePatrols(hours = PATROL_MUTE_HOURS, now = Date.now()): void {
  try {
    window.localStorage.setItem(PATROL_MUTE_KEY, String(now + hours * 60 * 60_000));
  } catch {
    // Ignore blocked storage.
  }
}

export function unmutePatrols(): void {
  try {
    window.localStorage.removeItem(PATROL_MUTE_KEY);
  } catch {
    // Ignore blocked storage.
  }
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/**
 * Live operational bulletins that Squire walks out to announce on a regular patrol interval.
 * Ordered from highest urgency to calm status so users always see high-signal operational info.
 */
export function buildBulletins(input: {
  counts?: MyIncidentCounts | null;
  health?: WorkspaceHealth | null;
  unassignedCritical?: number;
}): SquireBulletin[] {
  const out: SquireBulletin[] = [];
  const counts = input.counts;
  const health = input.health;
  const unassignedCritical = input.unassignedCritical ?? 0;

  if (health && health.slaAtRisk > 0) {
    out.push({
      id: `bulletin:sla:${health.slaAtRisk}`,
      tag: 'SLA Risk',
      tone: 'critical',
      mood: 'alert',
      text: `${plural(health.slaAtRisk, 'incident')} currently at SLA risk.`,
      action: {
        label: 'Check SLAs',
        ask: 'Which incidents have SLA at risk?',
        href: SLA_AT_RISK_HREF,
        hrefLabel: 'View',
      },
    });
  }

  if (counts && counts.unacked > 0) {
    out.push({
      id: `bulletin:my-unacked:${counts.unacked}`,
      tag: 'Needs Ack',
      tone: 'critical',
      mood: 'alert',
      text: `You have ${plural(counts.unacked, 'unacknowledged incident')} assigned.`,
      action: {
        label: 'Review mine',
        ask: 'My open incidents',
        href: MY_INCIDENTS_HREF,
        hrefLabel: 'Queue',
      },
    });
  }

  if (health?.coverageGap) {
    const gap = health.coverageGap;
    out.push({
      id: `bulletin:coverage:${gap.scheduleId}:${gap.count}`,
      tag: 'Coverage Gap',
      tone: 'critical',
      mood: 'alert',
      text:
        gap.count === 1
          ? `${gap.scheduleName} has no one on call right now.`
          : `${plural(gap.count, 'schedule')} have no on-call responder.`,
      action: {
        label: 'View schedule',
        href: gap.count === 1 ? `/schedules/${gap.scheduleId}` : '/schedules',
      },
    });
  }

  if (health?.ingestionDelayed) {
    out.push({
      id: 'bulletin:ingestion:delayed',
      tag: 'Ingestion',
      tone: 'critical',
      mood: 'alert',
      text: 'Alert ingestion is delayed (oldest pending event waited over 5m).',
      action: {
        label: 'Diagnose',
        ask: 'Why is alert ingestion delayed?',
        href: '/settings/system/health',
        hrefLabel: 'Health',
      },
    });
  }

  if (unassignedCritical > 0) {
    out.push({
      id: `bulletin:unassigned:${unassignedCritical}`,
      tag: 'Unassigned',
      tone: 'critical',
      mood: 'alert',
      text: `${plural(unassignedCritical, 'high-urgency incident')} still unassigned.`,
      action: {
        label: 'Show urgent',
        ask: 'What is on fire?',
        href: '/incidents?status=OPEN&urgency=HIGH',
        hrefLabel: 'Open',
      },
    });
  }

  if (health?.statusPage) {
    const sp = health.statusPage;
    out.push({
      id: `bulletin:status:${sp.status}:${sp.pageName}`,
      tag: 'Status Page',
      tone: 'elevated',
      mood: 'alert',
      text: `${sp.pageName} is ${sp.status.toLowerCase().replaceAll('_', ' ')}.`,
      action: sp.href
        ? { label: 'Open status', href: sp.href }
        : { label: 'Investigate', ask: `What is affecting ${sp.pageName}?` },
    });
  }

  if (health?.warRooms) {
    const wr = health.warRooms;
    out.push({
      id: `bulletin:warrooms:${wr.count}`,
      tag: 'War Rooms',
      tone: 'info',
      mood: 'thinking',
      text: `${plural(wr.count, 'active war room')} — latest: ${wr.title}.`,
      action: {
        label: 'Catch me up',
        ask: 'Catch me up',
        href: wr.count === 1 ? `/incidents/${wr.incidentId}` : '/incidents',
        hrefLabel: wr.count === 1 ? 'Open room' : 'All',
      },
    });
  }

  if (health && health.awaitingAck > 0) {
    out.push({
      id: `bulletin:awaiting:${health.awaitingAck}`,
      tag: 'Queue',
      tone: 'elevated',
      mood: 'listening',
      text: `${plural(health.awaitingAck, 'incident')} awaiting acknowledgment across services.`,
      action: {
        label: 'Triage fires',
        ask: 'What is on fire?',
        href: AWAITING_ACK_HREF,
        hrefLabel: 'Open',
      },
    });
  }

  if (health?.maintenance) {
    const m = health.maintenance;
    out.push({
      id: `bulletin:maintenance:${m.serviceId}:${m.count}`,
      tag: 'Maintenance',
      tone: 'info',
      mood: 'listening',
      text: `${maintenanceLabel(m)} right now.`,
      action: {
        label: m.count === 1 ? 'Open service' : 'View services',
        href: maintenanceHref(m),
      },
    });
  }

  if (health && health.runbooksRunning > 0) {
    out.push({
      id: `bulletin:runbooks:${health.runbooksRunning}`,
      tag: 'Runbooks',
      tone: 'info',
      mood: 'thinking',
      text: `${plural(health.runbooksRunning, 'automated runbook')} currently running.`,
      action: {
        label: 'Recent changes',
        ask: 'Show recent changes',
        href: '/runbooks/executions',
        hrefLabel: 'Runs',
      },
    });
  }

  if (out.length === 0) {
    out.push(
      {
        id: 'bulletin:calm:digest',
        tag: 'Watchtower',
        tone: 'calm',
        mood: 'success',
        text: 'All quiet on the watchtower. Want a quick summary of recent changes?',
        action: { label: 'Catch me up', ask: 'Catch me up' },
      },
      {
        id: 'bulletin:calm:oncall',
        tag: 'On-Call',
        tone: 'calm',
        mood: 'greeting',
        text: 'Wondering who is covering shifts right now? Ask anytime.',
        action: { label: 'Who is on call?', ask: 'Who is on call?' },
      }
    );
  }

  return out;
}

/** Up to 3 highest-priority global quick-prompts based on live operational signals. */
export function buildQuickPrompts(input: {
  counts?: MyIncidentCounts | null;
  health?: WorkspaceHealth | null;
  unassignedCritical?: number;
}): string[] {
  const picks: string[] = [];
  const add = (prompt: string) => {
    if (picks.length < 3 && !picks.includes(prompt)) picks.push(prompt);
  };
  if (input.health && input.health.slaAtRisk > 0) add('Which incidents have SLA at risk?');
  if (input.health?.ingestionDelayed) add('Why is alert ingestion delayed?');
  if (input.counts && input.counts.unacked > 0) add('My open incidents');
  if ((input.unassignedCritical ?? 0) > 0) add('What is on fire?');
  if (input.health?.warRooms) add('Catch me up');
  if (input.health?.statusPage) add(`What is affecting ${input.health.statusPage.pageName}?`);
  for (const fallback of DEFAULT_QUICK_PROMPTS) add(fallback);
  return picks;
}
