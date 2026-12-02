import { describe, expect, it } from 'vitest';
import { formatDateTime, formatScheduledAtTokens } from '@/lib/timezone';

describe('formatScheduledAtTokens', () => {
  it('renders the escalation token as a readable time and leaves bad tokens as text', () => {
    const iso = '2026-11-18T10:00:00.000Z';
    const out = formatScheduledAtTokens(
      `Escalation scheduled for [[scheduledAt=${iso}]] (5 minute delay)`,
      'UTC'
    );
    expect(out).toBe(
      `Escalation scheduled for ${formatDateTime(new Date(iso), 'UTC', { format: 'datetime' })} (5 minute delay)`
    );
    expect(out).not.toContain('[[');
    expect(formatScheduledAtTokens('at [[scheduledAt=nope]]', 'UTC')).toBe('at nope');
  });
});
