import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

describe('incident detail postmortem counts', () => {
  it('passes the true totals, not the length of the capped event/note slices', () => {
    const source = readFileSync('src/components/incident/IncidentDetailScreen.tsx', 'utf8');
    expect(source).toContain('eventCount={totalEventsCount}');
    expect(source).toContain('noteCount={totalNotesCount}');
    expect(source).not.toContain('eventCount={events.length}');
  });
});
