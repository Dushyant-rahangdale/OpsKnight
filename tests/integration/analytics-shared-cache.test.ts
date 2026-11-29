import { afterAll, beforeEach, expect, it, vi } from 'vitest';
import { testPrisma as db, resetDatabase } from '../helpers/test-db';

const generation = vi.hoisted(() => ({ value: 'gen-1' }));
vi.mock('@/lib/realtime-change-control-plane', () => ({
  getRealtimeChangeGeneration: async () => generation.value,
}));

import {
  cachedWithTime,
  invalidateCached,
  purgeExpiredAnalyticsCache,
  resetAnalyticsCacheForTests,
} from '@/lib/analytics/cache';

beforeEach(async () => {
  await resetDatabase();
  resetAnalyticsCacheForTests();
  generation.value = 'gen-1';
}, 30_000);
afterAll(async () => {
  await db.$disconnect();
});

const value = {
  at: new Date('2026-11-01T00:00:00.000Z'),
  total: BigInt(12),
  rows: [{ name: 'API' }],
};

it('another replica serves the shared result instead of recomputing it', async () => {
  const compute = vi.fn(async () => value);
  await cachedWithTime('mttr|scope-a|', compute);

  resetAnalyticsCacheForTests(); // a different replica: empty memory, same database
  const second = await cachedWithTime('mttr|scope-a|', compute);

  expect(compute).toHaveBeenCalledTimes(1);
  expect(second.value).toEqual(value);
  expect(second.value.at).toBeInstanceOf(Date);
});

it('recomputes once incident data changed, and drops shared rows on invalidation', async () => {
  const compute = vi.fn(async () => value);
  await cachedWithTime('mttr|scope-a|', compute);

  generation.value = 'gen-2';
  resetAnalyticsCacheForTests();
  await cachedWithTime('mttr|scope-a|', compute);
  expect(compute).toHaveBeenCalledTimes(2);

  invalidateCached('|scope-a|');
  await vi.waitFor(async () => expect(await db.analyticsCacheEntry.count()).toBe(0));
});

it('purges rows past their stale limit', async () => {
  await cachedWithTime('mttr|scope-a|', async () => value);
  expect(await purgeExpiredAnalyticsCache(new Date(Date.now() + 10 * 60_000))).toBe(1);
});
