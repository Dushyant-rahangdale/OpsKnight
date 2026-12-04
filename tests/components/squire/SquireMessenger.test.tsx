import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

import OpsKnightSquire, { type SquireProp } from '@/components/squire/OpsKnightSquire';
import SquireBarCompanion from '@/components/squire/SquireBarCompanion';
import { celebrateSquire } from '@/components/squire/squire-bus';
import { CONFETTI_COUNT } from '@/components/squire/squire-confetti';
import SquireComposer from '@/components/squire/SquireComposer';
import SquireMessage from '@/components/squire/SquireMessage';
import {
  buildBulletins,
  buildNotes,
  buildQuickPrompts,
  isPatrolMuted,
  nextNoteAt,
  type SquireNote,
} from '@/components/squire/squire-messages';
import { matchSlashCommands, type SlashCommand } from '@/components/squire/slash-commands';
import {
  emptyHeadline,
  formatLead,
  pendingLine,
  pickLine,
  presenceLabel,
} from '@/components/squire/squire-voice';

const NOW = Date.parse('2026-11-22T10:00:00Z');
const shift = (startMin: number, endMin: number, endClamped = false) => ({
  scheduleId: 'sch_1',
  scheduleName: 'Payments primary',
  start: new Date(NOW + startMin * 60_000).toISOString(),
  end: new Date(NOW + endMin * 60_000).toISOString(),
  endClamped,
});
const notesFor = (input: Partial<Parameters<typeof buildNotes>[0]> = {}) =>
  buildNotes({
    name: 'Pip',
    tone: 'calm',
    shifts: [],
    now: NOW,
    answerReady: null,
    ...input,
  });

describe('Squire voice', () => {
  it('is playful when calm and plain in a high-urgency incident', () => {
    expect(emptyHeadline('calm', 19, 'Asha')).toBe('Good evening, Asha. What shall we look into?');
    expect(emptyHeadline('calm', 9, null)).toBe('Good morning. What shall we look into?');
    expect(emptyHeadline('crisp', 19, 'Asha')).toBe('What are we investigating?');
    expect(pendingLine('crisp', 3)).toBe('Investigating…');
    expect(pendingLine('calm', 3)).not.toBe('Investigating…');
    expect(presenceLabel('idle', 'Ready when you are', 'calm')).toBe('At your service');
    expect(presenceLabel('error', 'Response interrupted', 'calm')).toBe('Response interrupted');
    expect(presenceLabel('idle', 'Ready when you are', 'crisp')).toBe('Ready when you are');
  });

  it('picks the same line for the same seed', () => {
    expect(pickLine(['a', 'b', 'c'], 4)).toBe(pickLine(['a', 'b', 'c'], 4));
    expect(pickLine(['a', 'b', 'c'], -1)).toBe('b');
  });

  it('formats how long until something happens', () => {
    expect(formatLead(90 * 60_000)).toBe('1h 30m');
    expect(formatLead(45 * 60_000)).toBe('45m');
    expect(formatLead(120 * 60_000)).toBe('2h');
    expect(formatLead(20_000)).toBe('under a minute');
  });
});

describe('Squire notes', () => {
  it('always carries the introduction first', () => {
    const [intro] = notesFor();
    expect(intro).toMatchObject({ id: 'intro', keep: 'forever', dismissLabel: 'Later' });
    expect(intro.title).toBe("Hi, I'm Pip.");
    expect(intro.asks).toEqual([
      'What is on fire right now?',
      'Who is on call?',
      'Show recent changes',
    ]);
  });

  it('gives an on-call heads-up within two hours of a shift, never earlier', () => {
    const soon = notesFor({ shifts: [shift(90, 600)] }).find(n => n.id.startsWith('on-call:'));
    expect(soon?.text).toBe('Heads up: your Payments primary shift starts in 1h 30m.');
    expect(soon?.action).toEqual({ label: 'View schedule', href: '/schedules/sch_1' });
    const crisp = notesFor({ shifts: [shift(90, 600)], tone: 'crisp' }).at(-1);
    expect(crisp?.text).toBe('On call for Payments primary in 1h 30m.');
    expect(notesFor({ shifts: [shift(180, 600)] }).some(n => n.id.startsWith('on-call:'))).toBe(
      false
    );
  });

  it('warns before a real handoff but not at the lookahead limit', () => {
    const ending = notesFor({ shifts: [shift(-60, 20)] }).at(-1);
    expect(ending?.id).toMatch(/^handoff:/);
    expect(ending?.text).toContain('ends in 20m');
    expect(notesFor({ shifts: [shift(-60, 20, true)] })).toHaveLength(1);
  });

  it('wakes exactly when the next note becomes due', () => {
    expect(nextNoteAt([shift(180, 600)], NOW)).toBe(NOW + 60 * 60_000);
    expect(nextNoteAt([], NOW)).toBeNull();
  });

  it('adds "answer ready" once per finished answer', () => {
    const ready = notesFor({ answerReady: 7 }).find(n => n.id === 'ready:7');
    expect(ready).toMatchObject({ text: 'Your answer is ready.', keep: 'page' });
  });
});

describe('slash commands', () => {
  it('matches by prefix and keeps incident commands to incident chats', () => {
    expect(matchSlashCommands('/', false).map(c => c.name)).not.toContain('similar');
    expect(matchSlashCommands('/', true).map(c => c.name)).toContain('similar');
    expect(matchSlashCommands('/fi', false).map(c => c.name)).toEqual(['fire']);
    expect(matchSlashCommands('/fire now', false)).toEqual([]);
    expect(matchSlashCommands('what /fire', false)).toEqual([]);
    // Change commands are offered only on the page they act on.
    expect(matchSlashCommands('/re', false).map(c => c.name)).not.toContain('rename');
    expect(matchSlashCommands('/re', false, 'service').map(c => c.name)).toContain('rename');
    expect(matchSlashCommands('/ov', false, 'schedule').map(c => c.name)).toEqual(['override']);
    expect(matchSlashCommands('/ov', false, 'service')).toEqual([]);
  });

  it('opens a list from "/" that the keyboard can pick from or dismiss', () => {
    const picked: SlashCommand[] = [];
    function Harness() {
      const [value, setValue] = useState('');
      return (
        <SquireComposer
          name="Pip"
          inputId="squire-input"
          inputRef={{ current: null }}
          value={value}
          maxLength={2000}
          placeholder="Ask"
          onChange={setValue}
          onSubmit={event => event.preventDefault()}
          onKeyDown={() => undefined}
          busy={false}
          canSend
          onStop={() => undefined}
          editing={false}
          onCancelEdit={() => undefined}
          chips={null}
          retentionDays={null}
          fullscreen={false}
          commands={matchSlashCommands(value, false)}
          onCommand={command => picked.push(command)}
        />
      );
    }
    render(<Harness />);
    const field = screen.getByLabelText('Message Pip');
    fireEvent.change(field, { target: { value: '/' } });
    expect(screen.getByRole('listbox', { name: 'Commands' })).toBeInTheDocument();
    expect(field).toHaveAttribute('aria-activedescendant', 'squire-input-commands-0');
    fireEvent.keyDown(field, { key: 'ArrowDown' });
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(picked.map(c => c.name)).toEqual(['mine']);
    fireEvent.keyDown(field, { key: 'Escape' });
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    fireEvent.change(field, { target: { value: '/n' } });
    fireEvent.click(screen.getByRole('option', { name: /\/new/ }));
    expect(picked.at(-1)).toMatchObject({ name: 'new' });
    expect(picked.at(-1)?.prompt).toBeUndefined();
  });
});

describe('Squire on the status bar', () => {
  let bar: HTMLDivElement;
  beforeEach(() => {
    vi.useFakeTimers();
    window.localStorage.clear();
    window.sessionStorage.clear();
    bar = document.createElement('div');
    bar.id = 'status-bar';
    document.body.appendChild(bar);
  });
  afterEach(() => {
    vi.useRealTimers();
    bar.remove();
    Reflect.deleteProperty(Element.prototype, 'animate');
    document.querySelector('[data-squire-confetti]')?.remove();
  });

  const renderCompanion = (notes: SquireNote[], onOpen = vi.fn(), onAsk = vi.fn()) =>
    render(
      <SquireBarCompanion
        name="Pip"
        open={false}
        onOpen={onOpen}
        onAsk={onAsk}
        launcherState="idle"
        animated={false}
        notes={notes}
      />
    );

  it('introduces himself once, without motion, and a question asks it in one click', async () => {
    const notes = notesFor();
    const onAsk = vi.fn();
    const first = renderCompanion(notes, vi.fn(), onAsk);
    expect(document.querySelector('.sqbar-scroll.open')).toBeNull();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_600);
    });
    expect(screen.getByRole('status')).toHaveTextContent("Hi, I'm Pip");
    expect(document.querySelector('.sqbar-scroll.open')).not.toBeNull();
    // Motion off: the scroll fades in instead of unrolling.
    expect(document.querySelector('.sqbar-scroll.still')).not.toBeNull();
    // The keyboard hint is part of the bubble; the live region announces the note itself.
    expect(document.querySelector('.sqbar-bubble')).toHaveTextContent('opens me anywhere');
    fireEvent.click(screen.getByRole('button', { name: 'What is on fire right now?' }));
    expect(onAsk).toHaveBeenCalledWith('What is on fire right now?');
    expect(window.localStorage.getItem('opsknight.squire.delivered')).toContain('intro');
    first.unmount();

    renderCompanion(notes);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });
    expect(document.querySelector('.sqbar-scroll.open')).toBeNull();
  });

  it('delivers on-call news after the intro and rolls the scroll away on "Got it"', async () => {
    window.localStorage.setItem('opsknight.squire.delivered', JSON.stringify(['intro']));
    renderCompanion(notesFor({ shifts: [shift(90, 600)] }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_600);
    });
    expect(screen.getByRole('status')).toHaveTextContent('starts in 1h 30m');
    expect(screen.getByRole('link', { name: 'View schedule' })).toHaveAttribute(
      'href',
      '/schedules/sch_1'
    );
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Got it' }));
      await vi.advanceTimersByTimeAsync(10);
    });
    expect(document.querySelector('.sqbar-scroll.open')).toBeNull();
  });

  it('holds a note while it is hovered and lets it go after the pointer leaves', async () => {
    window.localStorage.setItem('opsknight.squire.delivered', JSON.stringify(['intro']));
    // A different shift than the test above: delivered notes are remembered for the page.
    renderCompanion(notesFor({ shifts: [shift(100, 600)] }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_600);
    });
    const scroll = document.querySelector('.sqbar-scroll')!;
    // React derives enter/leave from over/out.
    fireEvent.pointerOver(scroll);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    expect(document.querySelector('.sqbar-scroll.open')).not.toBeNull();
    expect(screen.getByRole('status')).toHaveTextContent('starts in 1h 40m');
    fireEvent.pointerOut(scroll, { relatedTarget: document.body });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(16_000);
    });
    expect(document.querySelector('.sqbar-scroll.open')).toBeNull();
    // The live region stays mounted, empty between notes.
    expect(screen.getByRole('status')).toHaveTextContent('');
  });

  it('rests awake, dozes after two quiet minutes, and wakes on activity', async () => {
    window.localStorage.setItem('opsknight.squire.delivered', JSON.stringify(['intro']));
    renderCompanion([]);
    const stage = () => document.querySelector('.sqbar-stage')!;
    expect(stage().className).not.toContain('dozing');
    expect(stage().querySelector('svg')).toHaveAttribute('data-state', 'idle');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(125_000);
    });
    expect(stage().className).toContain('dozing');
    expect(stage().querySelector('svg')).toHaveAttribute('data-state', 'offline');
    await act(async () => {
      fireEvent.pointerMove(window);
    });
    expect(stage().className).not.toContain('dozing');
  });

  it('shows an unread dot when an answer is waiting', () => {
    render(
      <SquireBarCompanion
        name="Pip"
        open={false}
        onOpen={vi.fn()}
        launcherState="idle"
        animated={false}
        unread
      />
    );
    expect(screen.getByRole('button', { name: 'Ask Pip, an answer is ready' })).toBeInTheDocument();
    expect(document.querySelector('.sqbar-dot')).not.toBeNull();
  });

  it('shows a ready count badge and alert state without dozing', async () => {
    window.localStorage.setItem('opsknight.squire.delivered', JSON.stringify(['intro']));
    render(
      <SquireBarCompanion
        name="Pip"
        open={false}
        onOpen={vi.fn()}
        launcherState="alert"
        animated={false}
        readyCount={2}
      />
    );
    const stage = document.querySelector('.sqbar-stage')!;
    expect(stage.className).toContain('state-alert');
    expect(stage.querySelector('svg')).toHaveAttribute('data-state', 'alert');
    expect(screen.getByTestId('squire-bar-ready-badge')).toHaveTextContent('2');
    expect(screen.getByRole('button', { name: 'Ask Pip, 2 answers ready' })).toBeInTheDocument();

    // Even after 2+ quiet minutes, an active alert keeps him awake.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(125_000);
    });
    expect(stage.className).not.toContain('dozing');
  });

  it('opens a lightweight hover quick-actions strip with 1-click prompts and Escape dismissal', () => {
    window.localStorage.setItem('opsknight.squire.delivered', JSON.stringify(['intro']));
    const onOpen = vi.fn();
    const onAsk = vi.fn();
    render(
      <SquireBarCompanion
        name="Pip"
        open={false}
        onOpen={onOpen}
        onAsk={onAsk}
        launcherState="idle"
        animated={false}
        quickPrompts={['Similar incidents?', 'What could have caused this?', 'Which runbook fits?']}
      />
    );
    const actor = screen.getByRole('button', { name: 'Ask Pip' });
    fireEvent.pointerOver(actor);
    const quick = screen.getByRole('region', { name: 'Quick actions for Pip' });
    expect(quick).toBeInTheDocument();

    // Clicking a prompt sends it directly and closes the quick menu.
    fireEvent.click(screen.getByRole('button', { name: 'Similar incidents?' }));
    expect(onAsk).toHaveBeenCalledWith('Similar incidents?');
    expect(screen.queryByRole('region', { name: 'Quick actions for Pip' })).toBeNull();

    // Hover again and dismiss with Escape, returning focus to the mascot button.
    fireEvent.pointerOver(actor);
    const firstPrompt = screen.getByRole('button', { name: 'What could have caused this?' });
    firstPrompt.focus();
    fireEvent.keyDown(firstPrompt, { key: 'Escape' });
    expect(screen.queryByRole('region', { name: 'Quick actions for Pip' })).toBeNull();
    expect(actor).toHaveFocus();
  });

  it('cycles varied expressions at post and delivers live patrol banners on interval', async () => {
    window.localStorage.setItem('opsknight.squire.delivered', JSON.stringify(['intro']));
    const onAsk = vi.fn();
    const bulletins = buildBulletins({
      counts: { assigned: 3, unacked: 2 },
      health: {
        awaitingAck: 5,
        slaAtRisk: 1,
        maintenance: null,
        coverageGap: null,
        warRooms: {
          count: 2,
          incidentId: 'inc_1',
          title: 'Checkout API',
          since: new Date(NOW).toISOString(),
        },
        statusPage: null,
        runbooksRunning: 0,
        ingestionDelayed: false,
        asOf: NOW,
      },
      unassignedCritical: 4,
    });
    expect(bulletins.map(b => b.tag)).toEqual([
      'SLA Risk',
      'Needs Ack',
      'Unassigned',
      'War Rooms',
      'Queue',
    ]);

    render(
      <SquireBarCompanion
        name="Pip"
        open={false}
        onOpen={vi.fn()}
        onAsk={onAsk}
        launcherState="alert"
        animated
        bulletins={bulletins}
      />
    );

    const stage = () => document.querySelector('.sqbar-stage')!;
    expect(stage().querySelector('svg')).toHaveAttribute('data-prop', 'shield');
    // First completes a full lantern patrol round (walks out with lantern, watches, returns home).
    await act(async () => {
      await vi.advanceTimersByTimeAsync(22_500);
    });
    expect(stage().className).toContain('pose-watch');
    expect(stage().querySelector('svg')).toHaveAttribute('data-prop', 'lantern');

    // After returning home and resting for a calm gap, he plays a post expression (scout in alert).
    await act(async () => {
      await vi.advanceTimersByTimeAsync(28_000);
    });
    expect(stage().className).toContain('pose-scout');
    expect(stage().querySelector('svg')).toHaveAttribute('data-prop', 'none');

    // Banners stay calm and infrequent (after first 75s quiet patrol, then every 5 minutes).
    await act(async () => {
      await vi.advanceTimersByTimeAsync(28_000);
    });
    expect(document.querySelector('.sqbar-scroll.open')).not.toBeNull();
    expect(document.querySelector('.sqbar-bubble')).toHaveTextContent('SLA Risk');
    expect(document.querySelector('.sqbar-bubble')).toHaveTextContent(
      '1 incident currently at SLA risk.'
    );

    // Clicking the banner action asks Squire directly and rolls the banner away.
    fireEvent.click(screen.getByRole('button', { name: 'Check SLAs' }));
    expect(onAsk).toHaveBeenCalledWith('Which incidents have SLA at risk?');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });
    expect(document.querySelector('.sqbar-scroll.open')).toBeNull();
  });

  it('builds calm watchtower bulletins when everything is healthy', () => {
    const calm = buildBulletins({
      counts: { assigned: 0, unacked: 0 },
      health: {
        awaitingAck: 0,
        slaAtRisk: 0,
        maintenance: null,
        coverageGap: null,
        warRooms: null,
        statusPage: null,
        runbooksRunning: 0,
        ingestionDelayed: false,
        asOf: NOW,
      },
    });
    expect(calm.map(b => b.tag)).toEqual(['Watchtower', 'On-Call']);
  });

  it('stays peacefully asleep during dozing without running calm banners or patrol walks', async () => {
    window.localStorage.setItem('opsknight.squire.delivered', JSON.stringify(['intro']));
    const calm = buildBulletins({ counts: { assigned: 0, unacked: 0 }, health: null });
    render(
      <SquireBarCompanion
        name="Pip"
        open={false}
        onOpen={vi.fn()}
        launcherState="idle"
        animated
        bulletins={calm}
      />
    );
    const stage = () => document.querySelector('.sqbar-stage')!;
    // Advance past 2 minutes of inactivity so he dozes off.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(125_000);
    });
    expect(stage().className).toContain('dozing');

    // Advance further across patrol intervals: he stays peacefully asleep without waking for calm tips.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(35_000);
    });
    expect(stage().className).toContain('dozing');
    expect(stage().className).toContain('pose-rest');
    expect(document.querySelector('.sqbar-scroll.open')).toBeNull();
  });

  it('completes a lantern patrol round before cleaning his shield after a rest gap', async () => {
    window.localStorage.setItem('opsknight.squire.delivered', JSON.stringify(['intro']));
    const calm = buildBulletins({ counts: { assigned: 0, unacked: 0 }, health: null });
    render(
      <SquireBarCompanion
        name="Pip"
        open={false}
        onOpen={vi.fn()}
        launcherState="idle"
        animated
        bulletins={calm}
      />
    );
    const stage = () => document.querySelector('.sqbar-stage')!;

    // 1. Complete lantern patrol first (walks out with lantern, watches, walks home).
    await act(async () => {
      await vi.advanceTimersByTimeAsync(22_500);
    });
    expect(stage().className).toContain('pose-watch');
    expect(stage().querySelector('svg')).toHaveAttribute('data-prop', 'lantern');
    expect(stage().querySelector('.oksq-lantern-hang .oksq-lantern-halo')).not.toBeNull();

    // 2. After returning to post and resting calmly, cleans his shield then pauses to admire its gleam.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(28_000);
    });
    expect(stage().className).toContain('pose-polish');
    expect(stage().querySelector('svg')).toHaveAttribute('data-prop', 'shield');
    expect(stage().querySelector('.oksq-polish-rig')).not.toBeNull();
    expect(stage().querySelector('.oksq-feet')).not.toBeNull();
    expect(stage().querySelector('.oksq-leg-l')).not.toBeNull();
    expect(stage().querySelector('.oksq-leg-r')).not.toBeNull();
    expect(stage().querySelector('.oksq-boot-l')).not.toBeNull();
    expect(stage().querySelector('.oksq-boot-r')).not.toBeNull();
    expect(stage().querySelector('.oksq-forearm-l')).not.toBeNull();
    expect(stage().querySelector('.oksq-forearm-r')).not.toBeNull();
    expect(stage().querySelector('.oksq-torso')).not.toBeNull();
    expect(stage().querySelector('.oksq-belt')).not.toBeNull();
    expect(stage().querySelector('.oksq-scarf')).not.toBeNull();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });
    expect(stage().className).toContain('pose-admire');

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_000);
    });
    expect(stage().className).toContain('pose-rest');
  });

  it('lights the lantern halo and shifts ground glow horizontally between face-left and face-right', async () => {
    window.localStorage.setItem('opsknight.squire.delivered', JSON.stringify(['intro']));
    vi.spyOn(bar, 'getBoundingClientRect').mockReturnValue({
      x: 0,
      y: 872,
      left: 0,
      top: 872,
      right: 1200,
      bottom: 900,
      width: 1200,
      height: 28,
      toJSON: () => ({}),
    });
    render(
      <SquireBarCompanion name="Pip" open={false} onOpen={vi.fn()} launcherState="idle" animated />
    );

    const stage = () => document.querySelector('.sqbar-stage')!;
    const glow = () => document.querySelector('.sqbar-glow')!;
    const translateX = (el: Element | null) => {
      const match = (el as HTMLElement | null)?.style.transform.match(/translateX\(([-\d.]+)px\)/);
      return match ? Number(match[1]) : NaN;
    };

    // Walk left out onto a 1200px desktop bar (home=1132 -> lookout=864, 3484ms).
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_500);
    });
    expect(stage().className).toContain('face-left');
    expect(stage().className).toContain('lit');
    expect(glow().className).toContain('on');
    expect(stage().querySelector('.oksq-lantern-hang .oksq-lantern-halo')).not.toBeNull();
    expect(translateX(glow()) - translateX(stage())).toBe(-80);

    // Pause to watch (4600ms), then walk right back home (28664ms -> 32148ms).
    await act(async () => {
      await vi.advanceTimersByTimeAsync(9_000);
    });
    expect(stage().className).toContain('face-right');
    expect(stage().className).toContain('lit');
    expect(translateX(glow()) - translateX(stage())).toBe(-40);
  });

  it('includes ingestion delay, maintenance, direct links, and live quick-prompts', () => {
    const health = {
      awaitingAck: 2,
      slaAtRisk: 1,
      maintenance: {
        count: 1,
        serviceId: 'svc_pay',
        serviceName: 'Payments',
        endsAt: new Date(NOW + 30 * 60_000).toISOString(),
      },
      coverageGap: null,
      warRooms: {
        count: 1,
        incidentId: 'inc_42',
        title: 'Latency spike',
        since: new Date(NOW).toISOString(),
      },
      statusPage: null,
      runbooksRunning: 0,
      ingestionDelayed: true,
      asOf: NOW,
    };
    const bulletins = buildBulletins({ counts: { assigned: 1, unacked: 1 }, health });
    expect(bulletins.map(b => b.tag)).toEqual([
      'SLA Risk',
      'Needs Ack',
      'Ingestion',
      'War Rooms',
      'Queue',
      'Maintenance',
    ]);
    const warRoom = bulletins.find(b => b.tag === 'War Rooms');
    expect(warRoom?.action).toMatchObject({ ask: 'Catch me up', href: '/incidents/inc_42' });

    expect(buildQuickPrompts({ counts: { assigned: 1, unacked: 1 }, health })).toEqual([
      'Which incidents have SLA at risk?',
      'Why is alert ingestion delayed?',
      'My open incidents',
    ]);
    expect(buildQuickPrompts({ counts: null, health: null })).toEqual([
      'What is on fire?',
      'Who is on call?',
      'Catch me up',
    ]);
  });

  it('dismisses open banners with Escape and mutes/unmutes periodic patrol banners', async () => {
    window.localStorage.setItem('opsknight.squire.delivered', JSON.stringify(['intro']));
    const bulletins = buildBulletins({
      counts: { assigned: 0, unacked: 0 },
      health: {
        awaitingAck: 0,
        slaAtRisk: 1,
        maintenance: null,
        coverageGap: null,
        warRooms: null,
        statusPage: null,
        runbooksRunning: 0,
        ingestionDelayed: false,
        asOf: NOW,
      },
    });
    render(
      <SquireBarCompanion
        name="Pip"
        open={false}
        onOpen={vi.fn()}
        launcherState="idle"
        animated={false}
        bulletins={bulletins}
      />
    );

    // Wait for first patrol banner at 75s.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(75_500);
    });
    expect(document.querySelector('.sqbar-scroll.open')).not.toBeNull();
    expect(screen.getByRole('link', { name: 'View' })).toHaveAttribute('href', '/?view=breaching');

    // Escape dismisses open banner cleanly.
    fireEvent.keyDown(window, { key: 'Escape' });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });
    expect(document.querySelector('.sqbar-scroll.open')).toBeNull();

    // Advance 5 minutes for the next banner, then mute patrol banners from its header.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5 * 60_000 + 5_000);
    });
    expect(document.querySelector('.sqbar-scroll.open')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Mute patrol banners' }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });
    expect(document.querySelector('.sqbar-scroll.open')).toBeNull();
    expect(isPatrolMuted()).toBe(true);

    // Next 5-minute patrol interval stays muted.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5 * 60_000 + 5_000);
    });
    expect(document.querySelector('.sqbar-scroll.open')).toBeNull();

    // Hover and keyboard focus both expose quick actions & Escape closes cleanly.
    const actor = screen.getByRole('button', { name: 'Ask Pip' });
    fireEvent.pointerOver(actor);
    fireEvent.click(screen.getByRole('button', { name: 'Unmute patrol banners' }));
    expect(isPatrolMuted()).toBe(false);

    fireEvent.pointerOut(actor);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(220);
    });
    expect(screen.queryByRole('region', { name: 'Quick actions for Pip' })).toBeNull();

    fireEvent.focus(actor);
    const region = screen.getByRole('region', { name: 'Quick actions for Pip' });
    expect(region).toBeInTheDocument();
    fireEvent.keyDown(region, { key: 'Escape' });
    expect(screen.queryByRole('region', { name: 'Quick actions for Pip' })).toBeNull();
    expect(document.activeElement).toBe(actor);
  });

  it('renders all incident-ops props and celebrates All Clear with the emerald pennant', async () => {
    const propsAndSelectors: Array<[SquireProp, string]> = [
      ['spyglass', '.oksq-spyglass'],
      ['scroll', '.oksq-scroll'],
      ['horn', '.oksq-horn'],
      ['coffee', '.oksq-coffee'],
      ['checklist', '.oksq-checklist'],
      ['flag', '.oksq-flag'],
      ['popper', '.oksq-popper'],
    ];
    for (const [prop, selector] of propsAndSelectors) {
      const { container, unmount } = render(<OpsKnightSquire prop={prop} state="idle" animated />);
      expect(container.querySelector('svg')).toHaveAttribute('data-prop', prop);
      expect(container.querySelector(selector)).not.toBeNull();
      if (prop === 'popper') {
        expect(container.querySelector('.oksq-pop-ring')).not.toBeNull();
        expect(container.querySelector('.oksq-pop-flash')).not.toBeNull();
        // The confetti is thrown from squire-confetti.ts as HTML, not drawn inside the mascot.
        expect(container.querySelector('.oksq-confetti-piece')).toBeNull();
      }
      unmount();
    }

    window.localStorage.setItem('opsknight.squire.delivered', JSON.stringify(['intro']));
    const view = render(
      <SquireBarCompanion name="Pip" open={false} onOpen={vi.fn()} launcherState="alert" animated />
    );
    view.rerender(
      <SquireBarCompanion name="Pip" open={false} onOpen={vi.fn()} launcherState="idle" animated />
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000);
    });
    const stage = document.querySelector('.sqbar-stage')!;
    expect(stage.className).toContain('pose-flag');
    expect(stage.querySelector('svg')).toHaveAttribute('data-prop', 'flag');
    expect(stage.querySelector('.oksq-flag')).not.toBeNull();

    // Elements with SVG transform="rotate(... cx cy)" must keep view-box (0,0) origin so props stay in hand.
    const mascotCss = readFileSync(
      resolve(process.cwd(), 'src/components/squire/squire-mascot.css'),
      'utf8'
    );
    expect(mascotCss).not.toMatch(/\.opsknight-squire\s*\*\s*\{[^}]*transform-/);
    expect(mascotCss).toContain('.opsknight-squire :where(*:not([transform]))');
    expect(mascotCss).toContain(".opsknight-squire[data-prop='flag'] .oksq-arm-r");
    expect(mascotCss).toContain('.opsknight-squire .oksq-polish-rig');
  });

  it('walks out and blasts the party popper when an incident resolves, respects cooldown, and queues while chat is open', async () => {
    // jsdom has no Web Animations: stand in for it and let the test end the burst.
    const thrown: Array<() => void> = [];
    Object.defineProperty(Element.prototype, 'animate', {
      configurable: true,
      writable: true,
      value: vi.fn(() => {
        let end: () => void = () => {};
        const finished = new Promise<void>(resolve => {
          end = resolve;
        });
        thrown.push(end);
        return { finished, cancel: vi.fn() };
      }),
    });
    window.localStorage.setItem('opsknight.squire.delivered', JSON.stringify(['intro']));
    vi.spyOn(bar, 'getBoundingClientRect').mockReturnValue({
      left: 200,
      right: 1200,
      width: 1000,
      top: 860,
      bottom: 900,
      height: 40,
      x: 200,
      y: 860,
      toJSON: () => ({}),
    });
    const view = render(
      <SquireBarCompanion name="Pip" open={false} onOpen={vi.fn()} launcherState="alert" animated />
    );
    const stage = () => document.querySelector('.sqbar-stage')!;
    expect(stage().querySelector('svg')).toHaveAttribute('data-prop', 'shield');

    act(() => {
      celebrateSquire({ reason: 'resolved', incidentId: 'inc-party-1', count: 1 });
    });
    expect(stage().querySelector('svg')).toHaveAttribute('data-prop', 'popper');

    // Advances past turn crouch (140 + 150ms) into brisk walk out.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(400);
    });
    expect(stage().className).toContain('pose-walk');
    expect(stage().querySelector('svg')).toHaveAttribute('data-prop', 'popper');

    // Completes walk + settle (~1.97s total) and strikes pose-party with confetti burst.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_800);
    });
    expect(stage().className).toContain('pose-party');
    expect(stage().className).toContain('state-success');
    // The pop lands about 270 ms into the pose.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });
    // The popper's confetti: one burst of pieces thrown at the pop.
    expect(document.querySelectorAll('[data-squire-confetti] > div')).toHaveLength(CONFETTI_COUNT);
    expect(thrown).toHaveLength(CONFETTI_COUNT);

    // Finishes blast duration (3.2s) and return walk home (~1.97s).
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_500);
    });
    // Once every piece has landed the burst removes itself.
    await act(async () => {
      for (const end of thrown) end();
    });
    expect(document.querySelector('[data-squire-confetti]')).toBeNull();
    expect(stage().className).toContain('pose-rest');
    expect(stage().querySelector('svg')).toHaveAttribute('data-prop', 'shield');

    // Inside the 12s cooldown, another resolve is coalesced cleanly.
    act(() => {
      celebrateSquire({ reason: 'resolved', incidentId: 'inc-party-2', count: 1 });
    });
    expect(stage().className).toContain('pose-rest');

    // After cooldown expires while chat drawer is open, resolving queues until the drawer closes.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(13_000);
    });
    view.rerender(
      <SquireBarCompanion name="Pip" open onOpen={vi.fn()} launcherState="idle" animated />
    );
    act(() => {
      celebrateSquire({ reason: 'resolved', incidentId: 'inc-party-3', count: 1 });
    });
    expect(stage().className).toContain('pose-idle');

    view.rerender(
      <SquireBarCompanion name="Pip" open={false} onOpen={vi.fn()} launcherState="idle" animated />
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(400);
    });
    expect(stage().className).toContain('pose-walk');
    expect(stage().querySelector('svg')).toHaveAttribute('data-prop', 'popper');
  });

  it('delivers one Daily Spark quote per account per day without a patrol-mute toggle', async () => {
    window.localStorage.setItem('opsknight.squire.delivered', JSON.stringify(['intro']));
    const dayNow = Date.UTC(2026, 10, 30, 9, 0);
    const notesA = notesFor({ accountId: 'acct-1', timeZone: 'UTC', now: dayNow });
    const first = render(
      <SquireBarCompanion
        name="Pip"
        open={false}
        onOpen={vi.fn()}
        launcherState="idle"
        animated={false}
        notes={notesA}
      />
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_600);
    });
    expect(document.querySelector('.sqbar-scroll.open')).not.toBeNull();
    expect(document.querySelector('.sqbar-bubble')).toHaveTextContent('Daily Spark');
    expect(screen.queryByRole('button', { name: 'Mute patrol banners' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Thanks' }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });
    expect(document.querySelector('.sqbar-scroll.open')).toBeNull();
    first.unmount();

    // Same account on the same day never re-shows the quote, while a second account still gets its quote.
    const sameAccountRetry = render(
      <SquireBarCompanion
        name="Pip"
        open={false}
        onOpen={vi.fn()}
        launcherState="idle"
        animated={false}
        notes={notesFor({ accountId: 'acct-1', timeZone: 'UTC', now: dayNow + 3_600_000 })}
      />
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_000);
    });
    expect(document.querySelector('.sqbar-scroll.open')).toBeNull();
    sameAccountRetry.unmount();

    render(
      <SquireBarCompanion
        name="Pip"
        open={false}
        onOpen={vi.fn()}
        launcherState="idle"
        animated={false}
        notes={notesFor({ accountId: 'acct-2', timeZone: 'UTC', now: dayNow })}
      />
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_600);
    });
    expect(document.querySelector('.sqbar-scroll.open')).not.toBeNull();
    expect(document.querySelector('.sqbar-bubble')).toHaveTextContent('Daily Spark');
  });

  it('flushes a queued hidden-tab celebration when the tab becomes visible again', async () => {
    let hidden = true;
    const originalHidden = Object.getOwnPropertyDescriptor(document, 'hidden');
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
    try {
      render(
        <SquireBarCompanion
          name="Pip"
          open={false}
          onOpen={vi.fn()}
          launcherState="idle"
          animated
        />
      );
      const stage = () => document.querySelector('.sqbar-stage')!;

      act(() => {
        celebrateSquire({ reason: 'resolved', incidentId: 'inc-hidden-1', count: 1 });
      });
      expect(stage().className).not.toContain('pose-walk');
      expect(stage().querySelector('svg')).not.toHaveAttribute('data-prop', 'popper');

      hidden = false;
      act(() => {
        document.dispatchEvent(new Event('visibilitychange'));
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(400);
      });
      expect(stage().className).toContain('pose-walk');
      expect(stage().querySelector('svg')).toHaveAttribute('data-prop', 'popper');
    } finally {
      if (originalHidden) Object.defineProperty(document, 'hidden', originalHidden);
      else delete (document as { hidden?: boolean }).hidden;
    }
  });

  it('snaps Squire back to post if the tab hides mid-celebration', async () => {
    let hidden = false;
    const originalHidden = Object.getOwnPropertyDescriptor(document, 'hidden');
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
    try {
      render(
        <SquireBarCompanion
          name="Pip"
          open={false}
          onOpen={vi.fn()}
          launcherState="idle"
          animated
        />
      );
      const stage = () => document.querySelector<HTMLElement>('.sqbar-stage')!;
      const homeTransform = stage().style.transform;

      act(() => {
        celebrateSquire({ reason: 'resolved', incidentId: 'inc-hide-mid', count: 1 });
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2_200);
      });
      expect(stage().className).toContain('pose-party');
      expect(stage().style.transform).not.toBe(homeTransform);

      hidden = true;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(3_300);
      });
      expect(stage().className).toContain('pose-rest');
      expect(stage().style.transform).toBe(homeTransform);
    } finally {
      if (originalHidden) Object.defineProperty(document, 'hidden', originalHidden);
      else delete (document as { hidden?: boolean }).hidden;
    }
  });
});

describe('a helpful rating', () => {
  const rate = async (calm: boolean) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true }));
    const view = render(
      <SquireMessage
        turn={{ role: 'assistant', content: 'Two incidents are open.', mode: 'basic' }}
        index={1}
        name="Pip"
        busy={false}
        last
        animated
        onOutcome={() => undefined}
        onRetry={() => undefined}
        onEdit={() => undefined}
        onCheer={() => calm}
      />
    );
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Helpful answer' }));
    });
    const status = await screen.findByText('Thanks for the feedback.');
    const salute = status.closest('p')?.querySelector('[data-avatar="SQUIRE"] svg');
    view.unmount();
    vi.unstubAllGlobals();
    return salute;
  };

  it('gets a salute right where the person clicked, only when calm', async () => {
    expect(await rate(true)).toHaveAttribute('data-state', 'success');
    expect(await rate(false)).toBeFalsy();
  });
});
