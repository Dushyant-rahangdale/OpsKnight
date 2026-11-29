import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/prisma', () => ({ default: {} }));
vi.mock('@/lib/db-locks', () => ({
  acquireAdvisoryLock: vi.fn(),
  acquireSharedAdvisoryLock: vi.fn(),
  LOCK_KEYS: {},
}));

import { JIRA_MAX_CONCURRENT_PROVIDER_WORKFLOWS, withJiraBulkhead } from '@/lib/jira-concurrency';

afterEach(() => vi.useRealTimers());

describe('Jira provider bulkhead', () => {
  it('never runs more Jira calls than the limit, and runs the rest in turn', async () => {
    let running = 0;
    let peak = 0;
    const releases: Array<() => void> = [];
    const call = () =>
      withJiraBulkhead(async () => {
        running++;
        peak = Math.max(peak, running);
        await new Promise<void>(resolve => releases.push(resolve));
        running--;
      });
    const total = JIRA_MAX_CONCURRENT_PROVIDER_WORKFLOWS + 3;
    const done = Array.from({ length: total }, call);
    await vi.waitFor(() => expect(releases).toHaveLength(JIRA_MAX_CONCURRENT_PROVIDER_WORKFLOWS));

    let finished = 0;
    while (finished < total) {
      await vi.waitFor(() => expect(releases.length).toBeGreaterThan(0));
      releases.shift()!();
      finished++;
    }
    await Promise.all(done);
    expect(peak).toBe(JIRA_MAX_CONCURRENT_PROVIDER_WORKFLOWS);
    expect(running).toBe(0);
  });

  it('turns away a caller that waits longer than the fence wait, without leaking a slot', async () => {
    vi.useFakeTimers();
    const holders: Array<() => void> = [];
    const held = Array.from({ length: JIRA_MAX_CONCURRENT_PROVIDER_WORKFLOWS }, () =>
      withJiraBulkhead(() => new Promise<void>(resolve => holders.push(resolve)))
    );
    const rejected = withJiraBulkhead(async () => 'never');
    const assertion = expect(rejected).rejects.toMatchObject({ code: 'RATE_LIMIT_EXCEEDED' });
    await vi.advanceTimersByTimeAsync(5_001);
    await assertion;

    holders.forEach(release => release());
    await Promise.all(held);
    await expect(withJiraBulkhead(async () => 'ok')).resolves.toBe('ok');
  });
});
