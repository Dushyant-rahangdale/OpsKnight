import { describe, expect, it } from 'vitest';
import { buildScheduleBlocks, type LayerInput } from '@/lib/oncall';
import { planLayerRoster } from '@/lib/schedules/layer-rosters';

const DAY = 24 * 60 * 60 * 1000;
const start = new Date('2026-01-05T00:00:00.000Z');
const at = (days: number) => new Date(start.getTime() + days * DAY);
const member = (userId: string, position: number, active = true) => ({
  userId,
  position,
  active,
  user: { name: userId },
});

function layerOf(ids: string[], inactive: string[] = []): LayerInput {
  const members = ids.map((id, position) => member(id, position, !inactive.includes(id)));
  return {
    id: 'layer',
    name: 'Primary',
    start,
    end: null,
    rotationLengthHours: 24,
    users: members,
    rosters: [{ effectiveFrom: start, startPosition: 0, baseIndex: 0, members }],
  };
}

/** Who covers each daily slot from day 0, sampled at noon. */
function rota(layer: LayerInput, days = 8): string[] {
  const blocks = buildScheduleBlocks([layer], [], start, at(days), 'UTC');
  return Array.from({ length: days }, (_, day) => {
    const noon = at(day + 0.5);
    return blocks.find(block => block.start <= noon && noon < block.end)?.userId ?? '-';
  });
}

function change(layer: LayerInput, next: string[], timing: 'next-handoff' | 'now', now: Date) {
  const plan = planLayerRoster(layer, next, timing, now, 'UTC');
  if (!plan) return layer;
  return { ...layer, rosters: plan.roster ? [...plan.kept, plan.roster] : plan.kept };
}

describe('layer rosters keep past and current shifts fixed', () => {
  it('matches the plain rotation before any change', () => {
    expect(rota(layerOf(['A', 'B', 'C', 'D']))).toEqual(['A', 'B', 'C', 'D', 'A', 'B', 'C', 'D']);
  });

  it('removing someone mid-shift changes nothing until the next handoff, then the next due person goes', () => {
    // C is on call on day 2 when A is removed.
    const after = change(layerOf(['A', 'B', 'C', 'D']), ['B', 'C', 'D'], 'next-handoff', at(2.3));
    expect(rota(after)).toEqual(['A', 'B', 'C', 'D', 'B', 'C', 'D', 'B']);
  });

  it('removing the person on call "now" hands the rest of their shift to the next person only', () => {
    const now = at(2.3);
    const after = change(layerOf(['A', 'B', 'C', 'D']), ['A', 'B', 'D'], 'now', now);
    const blocks = buildScheduleBlocks([after], [], start, at(6), 'UTC');
    const coverAt = (when: Date) =>
      blocks.find(block => block.start <= when && when < block.end)?.userId;
    expect(coverAt(at(2.1))).toBe('C');
    expect(coverAt(at(2.5))).toBe('D');
    expect([3, 4, 5].map(day => coverAt(at(day + 0.5)))).toEqual(['A', 'B', 'D']);
  });

  it('adding someone joins the end of the order from the next handoff', () => {
    const after = change(
      layerOf(['A', 'B', 'C', 'D']),
      ['A', 'B', 'C', 'D', 'E'],
      'next-handoff',
      at(2.3)
    );
    expect(rota(after)).toEqual(['A', 'B', 'C', 'D', 'E', 'A', 'B', 'C']);
  });

  it('a deactivated member is covered by the next person for their turns only', () => {
    expect(rota(layerOf(['A', 'B', 'C', 'D'], ['C']))).toEqual([
      'A',
      'B',
      'D',
      'D',
      'A',
      'B',
      'D',
      'D',
    ]);
  });

  it('a second edit before the handoff replaces the pending one instead of stacking', () => {
    const now = at(2.3);
    const first = change(layerOf(['A', 'B', 'C', 'D']), ['B', 'C', 'D'], 'next-handoff', now);
    const second = change(first, ['A', 'B', 'C', 'D'], 'next-handoff', now);
    expect(second.rosters).toHaveLength(1);
    expect(rota(second)).toEqual(rota(layerOf(['A', 'B', 'C', 'D'])));
  });

  it('a layer that has not started yet simply takes the new order from its start', () => {
    const future = { ...layerOf(['A', 'B']), start: at(10) };
    future.rosters = [{ ...future.rosters![0], effectiveFrom: at(10) }];
    const plan = planLayerRoster(future, ['B', 'A'], 'next-handoff', at(1), 'UTC');
    expect(plan?.roster).toMatchObject({ effectiveFrom: at(10), startPosition: 0, baseIndex: 0 });
    expect(plan?.kept).toEqual([]);
  });
});
