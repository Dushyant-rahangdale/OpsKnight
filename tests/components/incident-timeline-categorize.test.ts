import { describe, expect, it } from 'vitest';
import {
  categorize,
  findNoteForEvent,
  formatNotificationMessage,
  graphMarkerLabel,
  hasLifecycleEvent,
} from '@/components/incident/detail/IncidentTimeline';
import { markerTooltipText } from '@/components/incident/detail/TimelineGraph';

describe('IncidentTimeline categorize filter heuristic', () => {
  it('categorizes NOTIFICATION type directly into NOTIFICATIONS', () => {
    expect(categorize('NOTIFICATION', 'SMS notification delivered to OpsKnight Admin')).toBe(
      'NOTIFICATIONS'
    );
    expect(categorize('NOTIFICATION', 'Voice call notification delivered to OpsKnight Admin')).toBe(
      'NOTIFICATIONS'
    );
    expect(categorize('NOTIFICATION', 'WhatsApp notification delivered to OpsKnight Admin')).toBe(
      'NOTIFICATIONS'
    );
    expect(categorize('NOTIFICATION', 'Push notification sent to OpsKnight Admin')).toBe(
      'NOTIFICATIONS'
    );
    expect(categorize('NOTIFICATION', 'Microsoft Teams notification delivered to #general')).toBe(
      'NOTIFICATIONS'
    );
    expect(categorize('NOTIFICATION', 'Slack notification sent to #alerts')).toBe('NOTIFICATIONS');
  });

  it('categorizes legacy and narrative notification messages into NOTIFICATIONS', () => {
    expect(categorize('EVENT', 'Voice call connected to OpsKnight Admin (+917720833966)')).toBe(
      'NOTIFICATIONS'
    );
    expect(categorize('EVENT', 'Voice call attempt to +1234567890')).toBe('NOTIFICATIONS');
    expect(categorize('EVENT', 'SMS alert sent to on-call responder')).toBe('NOTIFICATIONS');
    expect(categorize('EVENT', 'WhatsApp notification delivered')).toBe('NOTIFICATIONS');
    expect(categorize('EVENT', 'Push notification sent to device')).toBe('NOTIFICATIONS');
    expect(categorize('EVENT', 'Card dispatched to Teams channel')).toBe('NOTIFICATIONS');
  });

  it('categorizes lifecycle, notes, escalation, assignment, and integrations correctly', () => {
    expect(categorize('NOTE', 'Checking the database logs')).toBe('NOTES');
    expect(categorize('COMMENT', 'Pinned summary')).toBe('NOTES');
    expect(categorize('CREATED', 'Incident triggered and created')).toBe('LIFECYCLE');
    expect(categorize('ACKNOWLEDGED', 'Incident acknowledged by responder')).toBe('LIFECYCLE');
    expect(categorize('RESOLVED', 'Incident marked as resolved')).toBe('LIFECYCLE');
    expect(categorize('EVENT', 'Incident escalated to Tier 2')).toBe('ESCALATION');
    expect(categorize('EVENT', 'Incident assigned to John Doe')).toBe('ASSIGNMENT');
    expect(categorize('EVENT', 'Jira issue PROJ-123 created')).toBe('INTEGRATIONS');
    expect(categorize('EVENT', 'Slack channel #inc-123 created')).toBe('INTEGRATIONS');
  });
});

describe('IncidentTimeline findNoteForEvent', () => {
  const notes = [
    { id: 'far', time: 10_000 },
    { id: 'near', time: 4_000 },
  ];

  it('pairs a note-added event with the nearest note within 15 seconds', () => {
    expect(findNoteForEvent('Note added by Alex', 5_000, notes, new Set())?.id).toBe('near');
    expect(findNoteForEvent('Resolution note added by Alex', 5_000, notes, new Set())?.id).toBe(
      'near'
    );
  });

  it('does not hand a note to a description edit or a ChatOps join', () => {
    expect(findNoteForEvent('Description updated', 5_000, notes, new Set())).toBeUndefined();
    expect(
      findNoteForEvent('Alex joined via Slack ChatOps', 5_000, notes, new Set())
    ).toBeUndefined();
  });

  it('skips notes already paired and notes more than 15 seconds away', () => {
    expect(findNoteForEvent('Note added by Alex', 5_000, notes, new Set(['near']))?.id).toBe('far');
    expect(findNoteForEvent('Note added by Alex', 60_000, notes, new Set())).toBeUndefined();
  });
});

describe('hasLifecycleEvent', () => {
  const createdAt = new Date('2026-01-01T00:00:00Z');
  it('ignores a matching word written long after the lifecycle moment', () => {
    const events = [{ message: 'Jira issue created', createdAt: new Date('2026-01-01T02:00:00Z') }];
    expect(hasLifecycleEvent(events, /triggered|created/i, createdAt)).toBe(false);
  });
  it('matches the real lifecycle event written at that moment', () => {
    const events = [{ message: 'Incident triggered', createdAt: new Date('2026-01-01T00:00:01Z') }];
    expect(hasLifecycleEvent(events, /triggered|created/i, createdAt)).toBe(true);
  });
});

describe('activity graph tooltip text', () => {
  it('keeps a note on its "note added" line and truncates with an ellipsis', () => {
    expect(graphMarkerLabel('Resolution note added by Alex:\nResolution: rolled back')).toBe(
      'Resolution note added by Alex: Resolution: rolled back'
    );
    const long = graphMarkerLabel(`Note added by Alex:\n${'x'.repeat(300)}`);
    expect(long).toHaveLength(140);
    expect(long.endsWith('…')).toBe(true);
  });

  it('does not double the kind name the label already starts with', () => {
    expect(markerTooltipText({ kind: 'resolved', label: 'Resolved: disk freed' })).toBe(
      'Resolved: disk freed'
    );
    expect(markerTooltipText({ kind: 'resolved', label: 'Incident resolved by Alex' })).toBe(
      'Resolved: Incident resolved by Alex'
    );
  });
});

describe('formatNotificationMessage', () => {
  const slack = {
    id: 'n1',
    channel: 'SLACK',
    status: 'SENT',
    recipientDisplay: 'C0BTYNM54KB',
    createdAt: new Date(0),
  };
  it('names a linked Slack channel and falls back to its id', () => {
    expect(formatNotificationMessage(slack, { C0BTYNM54KB: 'all-opsknight' })).toBe(
      'Slack notification sent to #all-opsknight'
    );
    expect(formatNotificationMessage(slack, {})).toBe('Slack notification sent to C0BTYNM54KB');
  });
});
