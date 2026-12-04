'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  BellOff,
  CalendarClock,
  MessageSquareText,
  Sparkles,
} from 'lucide-react';
import { Button } from '@/components/ui/shadcn/button';
import OpsKnightSquire, { type SquireProp, type SquireState } from './OpsKnightSquire';
import { iconFor } from './SquireEmptyState';
import {
  DEFAULT_QUICK_PROMPTS,
  isDelivered,
  isPatrolMuted,
  markDelivered,
  mutePatrols,
  unmutePatrols,
  type SquireBulletin,
  type SquireNote,
  type SquireNoteTone,
} from './squire-messages';
import { shortcutLabel } from './squire-voice';
import { SQUIRE_CELEBRATE_EVENT, type SquireCelebrationDetail } from './squire-bus';
import './squire-bar.css';
import { fireConfetti } from './squire-confetti';

/**
 * Squire on duty: on desktop the mascot stands guard in the reserved corner of the status bar,
 * cycles lively watchman expressions & mini-plays so he never looks static, and regularly patrols
 * out along the bar with live operational banners (SLA risk, unacked queue, war rooms, coverage gaps).
 * Hovering opens quick actions + inline ask; clicking or ⌘J opens full chat.
 */

type Duty =
  | 'watch'
  | 'polish'
  | 'admire'
  | 'scout'
  | 'spyglass'
  | 'horn'
  | 'sip'
  | 'note'
  | 'flag'
  | 'party'
  | 'message'
  | 'rest';
type Pose = Duty | 'walk' | 'idle';
type MiniPlay =
  | 'scout'
  | 'polish'
  | 'think'
  | 'lantern'
  | 'wave'
  | 'spyglass'
  | 'horn'
  | 'coffee'
  | 'checklist'
  | 'flag';

/** Delay before the first live info banner appears. */
const PATROL_FIRST_MS = 75_000;
/** Calm interval between live info banners (5 minutes) so banners never feel spammy. */
const PATROL_INTERVAL_MS = 5 * 60_000;
/** Time between resting micro-expressions/plays when idle at post. */
const MICRO_PLAY_INTERVAL_MS = 20_000;
/** Complete lantern patrol round runs cleanly by itself, well spaced from solo post plays. */
const ROUND_FIRST_MS = 16_000;
const ROUND_GAP_MS = 95_000;
const IDLE_BEFORE_ROUND_MS = 12_000;
/** Minimum calm breather after any finished activity before the next one begins. */
const ACTIVITY_COOLDOWN_MS = 18_000;
/** He dozes off after this long without activity, and wakes on the next pointer, key or scroll. */
const DOZE_AFTER_MS = 2 * 60_000;
/** How long a note or banner stays up before he rolls the scroll away by himself. */
const NOTE_MS = 15_000;
const INTRO_MS = 20_000;
const BULLETIN_MS = 10_000;
const QUICK_CLOSE_DELAY_MS = 180;
/** Cooldown and dedup window so resolving multiple alerts throws one crisp party rather than a queue. */
const PARTY_COOLDOWN_MS = 12_000;
const PARTY_DEDUP_MS = 60_000;
const PARTY_QUEUE_TTL_MS = 30_000;
const EMPTY_NOTES: readonly SquireNote[] = [];
const EMPTY_BULLETINS: readonly SquireBulletin[] = [];

const CALM_PLAYS: readonly MiniPlay[] = [
  'polish',
  'coffee',
  'flag',
  'checklist',
  'spyglass',
  'wave',
];
const ALERT_PLAYS: readonly MiniPlay[] = ['scout', 'horn', 'spyglass', 'checklist', 'lantern'];

const PLAY_SPECS = new Map<
  Exclude<MiniPlay, 'polish'>,
  { pose: Pose; prop: SquireProp; mood?: SquireState; ms: number }
>([
  ['scout', { pose: 'scout', prop: 'none', ms: 4000 }],
  ['spyglass', { pose: 'spyglass', prop: 'spyglass', ms: 4200 }],
  ['horn', { pose: 'horn', prop: 'horn', mood: 'alert', ms: 3600 }],
  ['coffee', { pose: 'sip', prop: 'coffee', mood: 'greeting', ms: 4400 }],
  ['checklist', { pose: 'note', prop: 'checklist', mood: 'thinking', ms: 4400 }],
  ['flag', { pose: 'flag', prop: 'flag', mood: 'success', ms: 4000 }],
  ['think', { pose: 'idle', prop: 'shield', mood: 'thinking', ms: 4000 }],
  ['lantern', { pose: 'watch', prop: 'lantern', ms: 5200 }],
  ['wave', { pose: 'message', prop: 'none', mood: 'greeting', ms: 2800 }],
]);

const TAG_TONE_CLASS: Record<SquireNoteTone, string> = {
  critical: 'border-status-critical/40 bg-status-critical/15 text-status-critical-soft',
  elevated: 'border-status-elevated/40 bg-status-elevated/15 text-status-elevated-soft',
  info: 'border-status-info/40 bg-status-info/15 text-status-info-soft',
  calm: 'border-status-ok/40 bg-status-ok/15 text-status-ok-soft',
};

const CARD_SURFACE =
  'ok-inverse-surface relative rounded-2xl border border-border/90 bg-card/95 backdrop-blur-md text-card-foreground shadow-[0_14px_34px_-10px_rgb(0_0_0/0.55),inset_0_1px_0_rgb(255_255_255/0.05)]';

function NoteToneIcon({ note }: { note: SquireNote }) {
  if (note.tone === 'critical' || note.tone === 'elevated') {
    return (
      <AlertTriangle
        className={`mt-0.5 size-4 shrink-0 ${note.tone === 'critical' ? 'text-status-critical' : 'text-status-elevated'}`}
        aria-hidden="true"
      />
    );
  }
  if (note.tone === 'calm') {
    return <Sparkles className="mt-0.5 size-4 shrink-0 text-status-ok" aria-hidden="true" />;
  }
  if (note.id.startsWith('ready:') || note.tag) {
    return (
      <MessageSquareText className="mt-0.5 size-4 shrink-0 text-status-info" aria-hidden="true" />
    );
  }
  return <CalendarClock className="mt-0.5 size-4 shrink-0 text-status-shift" aria-hidden="true" />;
}

/** Throw the popper's confetti from the nozzle (the shockwave ring is centred on it), wherever the arm has put it. */
function throwConfetti(stage: HTMLElement | null) {
  const point =
    stage?.querySelector('.oksq-pop-ring')?.getBoundingClientRect() ??
    stage?.getBoundingClientRect();
  if (point) fireConfetti({ x: point.left + point.width / 2, y: point.top + point.height / 2 });
}

export default function SquireBarCompanion({
  name,
  open,
  onOpen,
  onAsk,
  launcherState,
  animated,
  notes = EMPTY_NOTES,
  bulletins = EMPTY_BULLETINS,
  unread = false,
  readyCount = 0,
  quickPrompts = DEFAULT_QUICK_PROMPTS,
  statusLabel,
}: {
  name: string;
  /** The chat panel is open: stay at the post, awake. */
  open: boolean;
  onOpen: () => void;
  /** Open the chat and ask this question (the introduction's one-click questions). */
  onAsk?: (question: string) => void;
  /** State the launcher reports (thinking while answering, alert on a high-urgency incident). */
  launcherState: SquireState;
  /** The administrator's "animate the assistant" setting. */
  animated: boolean;
  /** Notes to deliver, most important first; each is shown once (see squire-messages). */
  notes?: readonly SquireNote[];
  /** Live operational bulletins delivered periodically on patrol walks. */
  bulletins?: readonly SquireBulletin[];
  /** An answer finished while the chat was closed. */
  unread?: boolean;
  /** Number of completed background answers waiting to be read. */
  readyCount?: number;
  /** Up to 3 context-aware 1-click prompts shown in the hover quick menu. */
  quickPrompts?: readonly string[];
  /** What the assistant is doing, for the hover title. */
  statusLabel?: string;
}) {
  const [bar, setBar] = useState<DOMRect | null>(null);
  const [x, setX] = useState<number | null>(null);
  const [walkMs, setWalkMs] = useState(0);
  const [facing, setFacing] = useState<'left' | 'right'>('right');
  const [pose, setPose] = useState<Pose>('rest');
  const [mood, setMood] = useState<SquireState>('idle');
  const dozingRef = useRef(false);
  const [dozing, setDozing] = useState(false);
  const setDozingState = useCallback((next: boolean) => {
    dozingRef.current = next;
    setDozing(next);
  }, []);
  const [note, setNote] = useState<SquireNote | null>(null);
  // Bumped after a delivery (or a failed attempt) so the next waiting note gets its turn.
  const [noteTick, setNoteTick] = useState(0);
  const [partyTick, setPartyTick] = useState(0);
  const [scrollOpen, setScrollOpen] = useState(false);
  const [prop, setProp] = useState<SquireProp>('shield');
  const [awake, setAwake] = useState(false);
  const [cheer, setCheer] = useState(false);
  const [startle, setStartle] = useState(false);
  const [quickOpen, setQuickOpen] = useState(false);
  const [patrolMuted, setPatrolMuted] = useState(false);
  const suppressFocusMenu = useRef(false);
  const mountedAt = useRef(0);
  const lastActivity = useRef(0);
  const lastRound = useRef(0);
  const lastPatrolAt = useRef(0);
  const lastPlayAt = useRef(0);
  const lastPartyAt = useRef(0);
  const pendingPartyAt = useRef<number | null>(null);
  const celebratedIds = useRef(new Map<string, number>());
  const prevReady = useRef(readyCount);
  const prevLauncher = useRef(launcherState);
  const roundIdx = useRef(0);
  const playIdx = useRef(0);
  const bulletinIdx = useRef(0);
  const xRef = useRef<number | null>(null);
  const busy = useRef(false);
  const cancelled = useRef(false);
  const stageRef = useRef<HTMLDivElement>(null);
  const actorRef = useRef<HTMLButtonElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const quickRef = useRef<HTMLDivElement>(null);
  const quickCloseTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // The note's clock stops while the pointer or focus is on it; "Got it" ends it at once.
  const holding = useRef(false);
  const ended = useRef(false);
  // Pending waits of the current round; cancelling the round resolves them all at once.
  const waiters = useRef(new Set<() => void>());
  const wait = useCallback(
    (ms: number) =>
      new Promise<void>(resolve => {
        if (cancelled.current) return resolve();
        const done = () => {
          clearTimeout(timer);
          waiters.current.delete(done);
          resolve();
        };
        const timer = setTimeout(done, ms);
        waiters.current.add(done);
      }),
    []
  );

  // Leaving the page ends any round in flight instead of letting it walk on and set state afterwards.
  useEffect(() => {
    const pending = waiters.current;
    return () => {
      cancelled.current = true;
      for (const done of [...pending]) done();
    };
  }, []);

  // Track the status bar: it exists only on desktop layouts and moves with the sidebar.
  useEffect(() => {
    const element = document.getElementById('status-bar');
    if (!element) return;
    document.documentElement.dataset.squireBar = 'on';
    // Keep the previous object when nothing moved, so a resize that changes nothing here re-renders nothing.
    const measure = () =>
      setBar(previous => {
        const next = element.getBoundingClientRect();
        return previous &&
          previous.left === next.left &&
          previous.top === next.top &&
          previous.width === next.width &&
          previous.height === next.height
          ? previous
          : next;
      });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    window.addEventListener('resize', measure);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', measure);
      delete document.documentElement.dataset.squireBar;
    };
  }, []);

  // Home sits cleanly inside the reserved right-hand corner of the status bar.
  const home = bar ? bar.right - 68 : null;
  /** Snap to the post without walking (used when a round is cut short). */
  const snapHome = useCallback(() => {
    if (home === null) return;
    stageRef.current?.classList.remove('crouch', 'hurry', 'settle');
    xRef.current = home;
    setWalkMs(0);
    setX(home);
  }, [home]);
  useEffect(() => {
    if (home === null || busy.current) return;
    xRef.current = home;
    setWalkMs(0);
    setX(home);
  }, [home]);

  const motionAllowed = useCallback(
    () => animated && !(window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches ?? false),
    [animated]
  );

  const walkTo = useCallback(
    async (target: number, hurry = false) => {
      const from = xRef.current ?? target;
      const distance = Math.abs(target - from);
      if (distance < 2) return;
      const nextFacing = target < from ? 'left' : 'right';
      setFacing(prev => {
        if (prev !== nextFacing) return nextFacing;
        return prev;
      });
      await wait(140);
      stageRef.current?.classList.add('crouch');
      await wait(150);
      stageRef.current?.classList.remove('crouch');
      const ms = Math.max(1200, distance * (hurry ? 9 : 13));
      setWalkMs(ms);
      setPose('walk');
      if (hurry) stageRef.current?.classList.add('hurry');
      xRef.current = target;
      setX(target);
      await wait(ms);
      setPose('idle');
      stageRef.current?.classList.remove('hurry');
      stageRef.current?.classList.add('settle');
      await wait(480);
      stageRef.current?.classList.remove('settle');
    },
    [wait]
  );

  const clearQuickTimer = useCallback(() => {
    if (quickCloseTimer.current !== null) {
      clearTimeout(quickCloseTimer.current);
      quickCloseTimer.current = null;
    }
  }, []);

  const openQuickMenu = useCallback(() => {
    clearQuickTimer();
    setPatrolMuted(isPatrolMuted());
    setQuickOpen(true);
  }, [clearQuickTimer]);

  const scheduleQuickClose = useCallback(() => {
    clearQuickTimer();
    quickCloseTimer.current = setTimeout(() => {
      if (!quickRef.current?.contains(document.activeElement)) setQuickOpen(false);
    }, QUICK_CLOSE_DELAY_MS);
  }, [clearQuickTimer]);

  useEffect(() => () => clearQuickTimer(), [clearQuickTimer]);

  // Brief celebratory reaction when a background answer finishes while waiting.
  useEffect(() => {
    const previous = prevReady.current;
    prevReady.current = readyCount;
    if (readyCount <= previous || !motionAllowed()) return;
    const startTimer = setTimeout(() => setCheer(true), 0);
    const stopTimer = setTimeout(() => setCheer(false), 1_100);
    return () => {
      clearTimeout(startTimer);
      clearTimeout(stopTimer);
    };
  }, [readyCount, motionAllowed]);

  const round = useCallback(async () => {
    if (busy.current || !bar || home === null) return;
    const typing = document.activeElement?.matches(
      'input, textarea, select, [contenteditable="true"]'
    );
    if (open || document.hidden || typing || quickOpen || !motionAllowed()) return;
    busy.current = true;
    cancelled.current = false;
    lastRound.current = Date.now();
    const stop = () => cancelled.current;
    // He keeps to the right-hand part of the bar, away from the on-call and work items on the left.
    const at = (fraction: number) => bar.left + bar.width * fraction;
    try {
      // Complete lantern patrol round: walk out, pause to keep watch, return to post with lantern.
      const lookout = at(roundIdx.current % 2 === 0 ? 0.72 : 0.78);
      roundIdx.current += 1;
      setProp('lantern');
      setMood('listening');
      await walkTo(lookout);
      if (stop()) return;
      setPose('watch');
      await wait(4_600);
      if (stop()) return;
      if (home !== null) await walkTo(home);
    } finally {
      // Cut short (the chat opened): straight back to the post, no walk while the chat is open.
      if (cancelled.current) snapHome();
      setScrollOpen(false);
      setFacing('right');
      setProp('shield');
      setPose('rest');
      setMood('idle');
      const doneAt = Date.now();
      lastRound.current = doneAt;
      lastPlayAt.current = doneAt;
      busy.current = false;
      if (pendingPartyAt.current !== null) setPartyTick(tick => tick + 1);
    }
  }, [bar, home, open, quickOpen, motionAllowed, walkTo, wait, snapHome]);

  /** Rotate lively watchman expressions & mini-plays at his post so he never looks static. */
  const playAtPost = useCallback(
    async (override?: MiniPlay) => {
      if (busy.current || !bar || home === null) return;
      if (open || document.hidden || dozing || awake || quickOpen || !motionAllowed()) return;
      if (notes.some(item => !isDelivered(item))) return;
      const pool = launcherState === 'alert' ? ALERT_PLAYS : CALM_PLAYS;
      const kind = override ?? pool[playIdx.current % pool.length] ?? 'scout';
      if (!override) playIdx.current += 1;
      busy.current = true;
      cancelled.current = false;
      try {
        if (kind === 'polish') {
          setFacing('right');
          setProp('shield');
          setPose('polish');
          setMood('success');
          await wait(5200);
          if (!cancelled.current) {
            setPose('admire');
            await wait(1800);
          }
        } else {
          const spec = PLAY_SPECS.get(kind) ?? { pose: 'scout', prop: 'none', ms: 4000 };
          setFacing('right');
          setProp(spec.prop);
          setPose(spec.pose);
          setMood(spec.mood ?? (launcherState === 'alert' ? 'alert' : 'listening'));
          await wait(spec.ms);
        }
      } finally {
        setFacing('right');
        setProp('shield');
        setPose('rest');
        setMood('idle');
        lastPlayAt.current = Date.now();
        busy.current = false;
        if (pendingPartyAt.current !== null) setPartyTick(tick => tick + 1);
      }
    },
    [bar, home, open, dozing, awake, quickOpen, motionAllowed, notes, launcherState, wait]
  );

  /** Walk out briefly and fire a party popper blast when an incident resolves cleanly. */
  const celebrateResolved = useCallback(async () => {
    if (busy.current || !bar || home === null || open || document.hidden) return false;
    busy.current = true;
    cancelled.current = false;
    setDozingState(false);
    clearQuickTimer();
    setQuickOpen(false);
    const stop = () => cancelled.current || document.hidden;
    try {
      setMood('success');
      if (motionAllowed()) {
        setProp('popper');
        const partyX = Math.max(bar.left + bar.width * 0.64, home - 84);
        await walkTo(partyX, true);
        if (stop()) return true;
        setFacing('right');
        setPose('party');
        // The pop lands about 270 ms into the pose, when the ring and flash peak.
        await wait(270);
        if (stop()) return true;
        throwConfetti(stageRef.current);
        await wait(2_930);
        if (stop()) return true;
        setProp('shield');
        await walkTo(home);
      } else {
        setFacing('right');
        setProp('popper');
        setPose('party');
        await wait(1_600);
      }
    } finally {
      if (stop() || xRef.current !== home) snapHome();
      setFacing('right');
      setProp('shield');
      setPose('rest');
      setMood('idle');
      const doneAt = Date.now();
      lastPlayAt.current = doneAt;
      busy.current = false;
      if (pendingPartyAt.current !== null) setPartyTick(tick => tick + 1);
    }
    return true;
  }, [bar, home, open, motionAllowed, walkTo, wait, snapHome, setDozingState, clearQuickTimer]);

  useEffect(() => {
    const onCelebrate = (event: Event) => {
      const detail = (event as CustomEvent<SquireCelebrationDetail>).detail;
      if (detail?.reason !== 'resolved') return;
      const now = Date.now();
      for (const [id, ts] of celebratedIds.current) {
        if (now - ts > PARTY_DEDUP_MS) celebratedIds.current.delete(id);
      }
      if (detail.incidentId) {
        const seenAt = celebratedIds.current.get(detail.incidentId);
        if (seenAt !== undefined && now - seenAt < PARTY_DEDUP_MS) return;
        celebratedIds.current.set(detail.incidentId, now);
        if (celebratedIds.current.size > 32) {
          const oldest = celebratedIds.current.keys().next().value;
          if (oldest) celebratedIds.current.delete(oldest);
        }
      }
      if (now - lastPartyAt.current < PARTY_COOLDOWN_MS) return;
      lastPartyAt.current = now;
      pendingPartyAt.current = now;
      if (!busy.current && !open && !document.hidden && bar && home !== null) {
        pendingPartyAt.current = null;
        void celebrateResolved();
      }
    };
    window.addEventListener(SQUIRE_CELEBRATE_EVENT, onCelebrate);
    return () => window.removeEventListener(SQUIRE_CELEBRATE_EVENT, onCelebrate);
  }, [bar, home, open, celebrateResolved]);

  useEffect(() => {
    const queuedAt = pendingPartyAt.current;
    if (queuedAt === null || busy.current || open || document.hidden || !bar || home === null)
      return;
    pendingPartyAt.current = null;
    if (Date.now() - queuedAt > PARTY_QUEUE_TTL_MS) return;
    void celebrateResolved();
  }, [bar, home, open, partyTick, celebrateResolved]);

  // Flush queued hidden-tab celebrations as soon as the user returns to the tab.
  useEffect(() => {
    const onVisibilityChange = () => {
      if (!document.hidden && pendingPartyAt.current !== null) {
        setPartyTick(tick => tick + 1);
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, []);

  // Wave the All-Clear pennant proudly when transitioning from urgent alert back to calm.
  useEffect(() => {
    const previous = prevLauncher.current;
    prevLauncher.current = launcherState;
    if (previous !== 'alert' || launcherState !== 'idle') return;
    const timer = setTimeout(() => {
      void playAtPost('flag');
    }, 900);
    return () => clearTimeout(timer);
  }, [launcherState, playAtPost]);

  /** Carry one note or patrol bulletin: step out (with motion), show the banner, wait for reply or timeout, return. */
  const deliver = useCallback(
    async (next: SquireNote) => {
      if (busy.current || home === null || open) return false;
      const isBulletin = Boolean(next.tag) && next.keep === 'page';
      busy.current = true;
      cancelled.current = false;
      ended.current = false;
      const urgent = next.tone === 'critical' || next.tone === 'elevated';
      const wokeUrgent = dozingRef.current && urgent;
      setDozingState(false);
      try {
        if (wokeUrgent && motionAllowed()) {
          setMood('alert');
          setStartle(true);
          await wait(440);
          setStartle(false);
          if (cancelled.current) return true;
        }
        setMood(next.mood ?? 'greeting');
        if (motionAllowed()) {
          setProp(urgent ? 'lantern' : 'scroll');
          const patrolX =
            isBulletin && bar ? Math.max(bar.left + bar.width * 0.62, home - 92) : home - 64;
          await walkTo(patrolX, next.tone === 'critical' || !isBulletin);
          if (cancelled.current) return true;
          setFacing('right');
        }
        setNote(next);
        setProp('none');
        setPose('message');
        clearQuickTimer();
        setQuickOpen(false);
        setScrollOpen(true);
        // Fixed notes persist delivery; rotating bulletins cycle cleanly on patrol intervals.
        if (!isBulletin) markDelivered(next);
        let left = next.id === 'intro' ? INTRO_MS : isBulletin ? BULLETIN_MS : NOTE_MS;
        while (left > 0 && !ended.current && !cancelled.current) {
          const started = Date.now();
          await wait(Math.min(left, 250));
          if (!holding.current) left -= Date.now() - started;
        }
      } finally {
        setStartle(false);
        setProp('none');
        setScrollOpen(false);
        setMood('idle');
        if (cancelled.current) snapHome();
        else if (motionAllowed()) await walkTo(home);
        setFacing('right');
        setProp('shield');
        setPose('rest');
        busy.current = false;
        const now = Date.now();
        lastPatrolAt.current = now;
        lastPlayAt.current = now;
        if (pendingPartyAt.current !== null) setPartyTick(tick => tick + 1);
        if (!isBulletin) setNoteTick(tick => tick + 1);
      }
      return true;
    },
    [bar, home, open, motionAllowed, walkTo, wait, snapHome, clearQuickTimer, setDozingState]
  );

  /** Roll the scroll away now: ends the current wait, so he walks back as after a timeout. */
  const dismiss = useCallback(() => {
    ended.current = true;
    for (const done of [...waiters.current]) done();
  }, []);

  /** Mute periodic patrol banners for a shift (4h) while keeping answers and on-call reminders active. */
  const snoozePatrol = useCallback(() => {
    mutePatrols();
    setPatrolMuted(true);
    dismiss();
  }, [dismiss]);

  useEffect(() => {
    if (!scrollOpen || open) return;
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      const focusedInside = scrollRef.current?.contains(document.activeElement) ?? false;
      if (!focusedInside && document.querySelector('[role="dialog"]')) return;
      dismiss();
      if (focusedInside) actorRef.current?.focus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [scrollOpen, open, dismiss]);

  // The first note still waiting is delivered after a short pause; hidden tabs and running rounds retry.
  useEffect(() => {
    if (!bar || home === null || open) return;
    const next = notes.find(item => !isDelivered(item));
    if (!next) return;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const timer = setTimeout(
      () => {
        void (async () => {
          if (!document.hidden && (await deliver(next))) return;
          retry = setTimeout(() => setNoteTick(tick => tick + 1), 5_000);
        })();
      },
      next.id === 'intro' ? 2_500 : 1_500
    );
    return () => {
      clearTimeout(timer);
      clearTimeout(retry);
    };
  }, [bar, home, open, notes, deliver, noteTick]);

  // Regular watchman patrols with important live banners, plus resting multi-expression plays.
  useEffect(() => {
    if (!bar) return;
    const nowInit = Date.now();
    if (!mountedAt.current) {
      mountedAt.current = nowInit;
      lastPlayAt.current = nowInit;
      lastActivity.current = nowInit;
    }
    const touch = () => {
      lastActivity.current = Date.now();
      if (dozingRef.current) setDozingState(false);
    };
    const events = ['pointermove', 'pointerdown', 'keydown', 'wheel', 'scroll'] as const;
    for (const event of events)
      window.addEventListener(event, touch, { passive: true, capture: true });
    const check = setInterval(() => {
      const now = Date.now();
      const shouldDoze = launcherState === 'idle' && now - lastActivity.current >= DOZE_AFTER_MS;
      if (!busy.current && shouldDoze) {
        setDozingState(true);
      }
      if (busy.current || open || document.hidden || quickOpen) return;
      if (notes.some(item => !isDelivered(item))) return;

      const patrolDue = lastPatrolAt.current
        ? now - lastPatrolAt.current >= PATROL_INTERVAL_MS
        : now - mountedAt.current >= PATROL_FIRST_MS;

      if (bulletins.length > 0 && patrolDue && !isPatrolMuted(now)) {
        const nextBulletin = bulletins[bulletinIdx.current % bulletins.length];
        if (
          nextBulletin &&
          (!shouldDoze || nextBulletin.tone === 'critical' || nextBulletin.tone === 'elevated')
        ) {
          bulletinIdx.current += 1;
          void deliver({ ...nextBulletin, keep: 'page', dismissLabel: 'Got it' });
          return;
        }
      }

      if (!motionAllowed() || dozing || shouldDoze) return;

      const cooldownClear = now - lastPlayAt.current >= ACTIVITY_COOLDOWN_MS;
      const roundDue = lastRound.current
        ? now - lastRound.current >= ROUND_GAP_MS
        : now - mountedAt.current >= ROUND_FIRST_MS;
      if (cooldownClear && now - lastActivity.current >= IDLE_BEFORE_ROUND_MS && roundDue) {
        void round();
        return;
      }

      if (!awake && now - lastPlayAt.current >= MICRO_PLAY_INTERVAL_MS) {
        void playAtPost();
      }
    }, 5_000);
    return () => {
      clearInterval(check);
      for (const event of events) window.removeEventListener(event, touch, { capture: true });
    };
  }, [
    bar,
    open,
    quickOpen,
    dozing,
    awake,
    launcherState,
    notes,
    bulletins,
    deliver,
    round,
    playAtPost,
    motionAllowed,
    setDozingState,
  ]);

  // Opening the chat cuts the round short at once: props away, scroll closed, back at his post.
  useEffect(() => {
    if (!open) return;
    clearQuickTimer();
    const resetQuick = setTimeout(() => setQuickOpen(false), 0);
    if (busy.current) {
      cancelled.current = true;
      for (const done of [...waiters.current]) done();
      setScrollOpen(false);
      setProp('shield');
      snapHome();
    }
    return () => clearTimeout(resetQuick);
  }, [open, snapHome, clearQuickTimer]);

  if (!bar || x === null) return null;

  // Answering/offline freezes him at his post; alert keeps him awake while still letting patrols & plays run.
  const locked = open || (launcherState !== 'idle' && launcherState !== 'alert');
  const resting = pose === 'rest' && !locked;
  const shownState: SquireState = locked
    ? launcherState === 'idle'
      ? 'listening'
      : launcherState
    : resting
      ? launcherState === 'alert'
        ? 'alert'
        : dozing && !awake
          ? 'offline'
          : 'idle'
      : mood;
  const shownPose: Pose = locked ? 'idle' : pose;
  const lit = prop === 'lantern';
  const showQuick = quickOpen && !open && !scrollOpen;
  const prompts = (quickPrompts.length > 0 ? quickPrompts : DEFAULT_QUICK_PROMPTS).slice(0, 3);
  const actorLabel =
    readyCount > 0
      ? `Ask ${name}, ${readyCount} answer${readyCount === 1 ? '' : 's'} ready`
      : unread
        ? `Ask ${name}, an answer is ready`
        : launcherState === 'alert'
          ? `Ask ${name}, urgent incident open`
          : `Ask ${name}`;

  const submitQuick = (question: string) => {
    clearQuickTimer();
    setQuickOpen(false);
    if (onAsk) onAsk(question);
    else onOpen();
  };

  const glowOffset = facing === 'left' ? -80 : -40;

  return (
    <>
      <div
        className={`sqbar-glow${lit ? ' on' : ''}`}
        style={{ transform: `translateX(${x + glowOffset}px)`, transitionDuration: `${walkMs}ms` }}
        aria-hidden="true"
      />
      <div
        ref={stageRef}
        className={`sqbar-stage pose-${shownPose} face-${facing} state-${shownState}${lit ? ' lit' : ''}${startle ? ' startle' : ''}${resting && awake ? ' awake' : ''}${resting && cheer ? ' cheer' : ''}${resting && launcherState === 'idle' && dozing && !awake ? ' dozing' : ''}`}
        style={{ transform: `translateX(${x}px)`, transitionDuration: `${walkMs}ms` }}
      >
        <button
          ref={actorRef}
          type="button"
          className="sqbar-actor"
          onPointerDown={() => {
            suppressFocusMenu.current = true;
          }}
          onClick={() => {
            clearQuickTimer();
            setQuickOpen(false);
            onOpen();
          }}
          onPointerEnter={event => {
            setAwake(true);
            if (event.pointerType !== 'touch' && !open && !scrollOpen) openQuickMenu();
          }}
          onPointerLeave={() => {
            setAwake(false);
            scheduleQuickClose();
          }}
          onFocus={() => {
            setAwake(true);
            if (suppressFocusMenu.current) {
              suppressFocusMenu.current = false;
              return;
            }
            if (!open && !scrollOpen) openQuickMenu();
          }}
          onBlur={event => {
            setAwake(false);
            if (!quickRef.current?.contains(event.relatedTarget)) scheduleQuickClose();
          }}
          onKeyDown={event => {
            if (event.key === 'Escape' && quickOpen) {
              event.stopPropagation();
              clearQuickTimer();
              setQuickOpen(false);
            }
          }}
          aria-label={actorLabel}
          title={`${statusLabel ? `${name}: ${statusLabel}` : `Ask ${name}`} · ${shortcutLabel()}`}
        >
          <span className="sqbar-contact" aria-hidden="true" />
          <OpsKnightSquire
            state={shownState}
            variant="full"
            size={56}
            animated={animated}
            prop={prop}
            label=""
            aria-hidden="true"
          />
        </button>
        {readyCount > 0 ? (
          <span data-testid="squire-bar-ready-badge" className="sqbar-badge" aria-hidden="true">
            {readyCount}
          </span>
        ) : (
          unread && <span className="sqbar-dot" aria-hidden="true" />
        )}
      </div>
      {/* Always mounted, so screen readers hear each note when it arrives. */}
      <p role="status" className="sr-only">
        {scrollOpen && note ? [note.title, note.text].filter(Boolean).join('. ') : ''}
      </p>
      <div
        ref={scrollRef}
        className={`sqbar-scroll${scrollOpen ? ' open' : ''}${animated ? '' : ' still'}`}
        aria-hidden={!scrollOpen}
        // A note waits while the pointer or focus is on it (WCAG 2.2.1), so it is never timed out mid-read.
        onPointerEnter={() => (holding.current = true)}
        onPointerLeave={() => (holding.current = false)}
        onFocus={() => (holding.current = true)}
        onBlur={() => (holding.current = false)}
        // The bubble ends just past his right edge, so its tail points at him and it stays on the bar.
        style={{ transform: `translateX(${x + 60}px) translateX(-100%)` }}
      >
        <div
          className={`sqbar-bubble ${CARD_SURFACE} ${note?.asks ? 'w-72 pt-4' : note ? 'w-max max-w-72 pt-3.5' : 'w-max max-w-72 pt-4'} px-3.5 pb-2.5`}
        >
          {/* Trimmer heraldic pennant: Squire's signature touch without excess top whitespace. */}
          <span className="sqbar-pennant absolute -top-2.5 left-3.5 font-display font-semibold text-white">
            {name}
          </span>
          <span
            aria-hidden="true"
            className="absolute -bottom-[7px] right-[26px] size-3 rotate-45 border-b border-r border-border/90 bg-card/95"
          />
          {note?.asks ? (
            <>
              <p className="font-display text-base font-semibold leading-5">{note.title}</p>
              <p className="mt-0.5 text-sm leading-snug text-muted-foreground">{note.text}</p>
              <ul className="-mx-1.5 mt-2 space-y-0.5">
                {note.asks.map(question => {
                  const Icon = iconFor(question);
                  return (
                    <li key={question}>
                      <button
                        type="button"
                        onClick={() => onAsk?.(question)}
                        tabIndex={scrollOpen ? 0 : -1}
                        className="flex min-h-8 w-full items-center gap-2 rounded-lg px-2 py-1 text-left text-sm transition-colors hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
                      >
                        <Icon className="size-4 shrink-0 text-status-critical" aria-hidden="true" />
                        {question}
                      </button>
                    </li>
                  );
                })}
              </ul>
              <div className="mt-2 flex items-center justify-between border-t border-border/70 pt-2">
                <span className="text-2xs text-muted-foreground">
                  <kbd className="rounded border border-border/80 bg-background/60 px-1 font-sans text-2xs">
                    {shortcutLabel()}
                  </kbd>{' '}
                  opens me anywhere
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-7 px-2 text-xs"
                  onClick={dismiss}
                  tabIndex={scrollOpen ? 0 : -1}
                >
                  {note.dismissLabel}
                </Button>
              </div>
            </>
          ) : note ? (
            <>
              {note.tag && (
                <div className="-mt-0.5 mb-1.5 flex min-h-4 items-center justify-end gap-1.5 pl-16">
                  <span
                    className={`inline-flex items-center rounded-full border px-2 py-0.5 text-2xs font-semibold leading-none ${TAG_TONE_CLASS[note.tone ?? 'info']}`}
                  >
                    {note.tag}
                  </span>
                  {note.keep === 'page' && (
                    <button
                      type="button"
                      onClick={snoozePatrol}
                      tabIndex={scrollOpen ? 0 : -1}
                      aria-label="Mute patrol banners"
                      title="Mute patrol banners for 4 hours"
                      className="-mr-1 inline-flex size-5 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
                    >
                      <BellOff className="size-3" aria-hidden="true" />
                    </button>
                  )}
                </div>
              )}
              <p className="flex items-start gap-2.5 text-sm leading-snug">
                <NoteToneIcon note={note} />
                <span>{note.text}</span>
              </p>
              <div className="mt-2 flex items-center justify-end gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
                  onClick={dismiss}
                  tabIndex={scrollOpen ? 0 : -1}
                >
                  {note.dismissLabel}
                </Button>
                {note.action &&
                  ('ask' in note.action ? (
                    <>
                      {note.action.href && (
                        <Link
                          href={note.action.href}
                          prefetch={false}
                          onClick={dismiss}
                          tabIndex={scrollOpen ? 0 : -1}
                          className="inline-flex h-7 items-center rounded-md px-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
                        >
                          {note.action.hrefLabel ?? 'Open'}
                        </Link>
                      )}
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        className="h-7 px-2.5 text-xs"
                        onClick={() => {
                          const question =
                            note.action && 'ask' in note.action ? note.action.ask : '';
                          dismiss();
                          if (question) onAsk?.(question);
                          else onOpen();
                        }}
                        tabIndex={scrollOpen ? 0 : -1}
                      >
                        {note.action.label}
                      </Button>
                    </>
                  ) : 'open' in note.action ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      className="h-7 px-2.5 text-xs"
                      onClick={() => {
                        dismiss();
                        onOpen();
                      }}
                      tabIndex={scrollOpen ? 0 : -1}
                    >
                      {note.action.label}
                    </Button>
                  ) : (
                    <Button asChild size="sm" variant="secondary" className="h-7 px-2.5 text-xs">
                      <Link
                        href={note.action.href}
                        prefetch={false}
                        onClick={dismiss}
                        tabIndex={scrollOpen ? 0 : -1}
                      >
                        {note.action.label}
                      </Link>
                    </Button>
                  ))}
              </div>
            </>
          ) : (
            <button
              type="button"
              onClick={onOpen}
              tabIndex={scrollOpen ? 0 : -1}
              className="block w-full rounded-lg text-left text-sm font-medium focus-visible:outline-2 focus-visible:outline-ring"
            >
              Need a hand? Ask me anything.
            </button>
          )}
        </div>
      </div>
      {showQuick && (
        <div
          ref={quickRef}
          role="region"
          aria-label={`Quick actions for ${name}`}
          className={`sqbar-quick${animated ? '' : ' still'}`}
          onPointerEnter={openQuickMenu}
          onPointerLeave={scheduleQuickClose}
          onFocus={clearQuickTimer}
          onBlur={event => {
            if (!event.currentTarget.contains(event.relatedTarget)) scheduleQuickClose();
          }}
          onKeyDown={event => {
            if (event.key === 'Escape') {
              event.stopPropagation();
              clearQuickTimer();
              setQuickOpen(false);
              suppressFocusMenu.current = true;
              actorRef.current?.focus();
            }
          }}
          style={{ transform: `translateX(${x + 60}px) translateX(-100%)` }}
        >
          <div className={`sqbar-quick-card ${CARD_SURFACE} w-max min-w-52 max-w-64 p-1.5`}>
            <span
              aria-hidden="true"
              className="absolute -bottom-[7px] right-[26px] size-3 rotate-45 border-b border-r border-border/90 bg-card/95"
            />
            <div className="mb-1 flex items-center justify-between gap-2 border-b border-border/60 px-2 pb-1 pt-0.5 text-2xs text-muted-foreground">
              <span className="inline-flex items-center gap-1.5 font-medium text-foreground/90">
                <span className="size-1.5 rounded-full bg-status-critical" aria-hidden="true" />
                Ask {name}
              </span>
              <span className="inline-flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    if (patrolMuted) {
                      unmutePatrols();
                      setPatrolMuted(false);
                    } else {
                      mutePatrols();
                      setPatrolMuted(true);
                    }
                  }}
                  aria-label={patrolMuted ? 'Unmute patrol banners' : 'Mute patrol banners'}
                  title={patrolMuted ? 'Resume patrol banners' : 'Mute patrol banners for 4 hours'}
                  className={`inline-flex h-4 items-center gap-1 rounded px-1 text-2xs transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring ${patrolMuted ? 'bg-status-elevated/15 text-status-elevated-soft' : 'text-muted-foreground'}`}
                >
                  {patrolMuted ? (
                    <>
                      <Bell className="size-2.5" aria-hidden="true" />
                      <span>Muted</span>
                    </>
                  ) : (
                    <BellOff className="size-2.5" aria-hidden="true" />
                  )}
                </button>
                <kbd className="rounded border border-border/80 bg-background/60 px-1 font-sans text-2xs">
                  {shortcutLabel()}
                </kbd>
              </span>
            </div>
            <ul className="space-y-0.5">
              {prompts.map(question => {
                const Icon = iconFor(question);
                return (
                  <li key={question}>
                    <button
                      type="button"
                      onClick={() => submitQuick(question)}
                      className="flex min-h-7 w-full items-center gap-2 rounded-lg px-2 py-1 text-left text-xs font-medium transition-colors hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
                    >
                      <Icon className="size-3.5 shrink-0 text-status-critical" aria-hidden="true" />
                      <span className="truncate">{question}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        </div>
      )}
    </>
  );
}
