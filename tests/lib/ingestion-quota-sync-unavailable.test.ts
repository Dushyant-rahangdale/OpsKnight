import { describe, expect, it, vi } from 'vitest';
import { checkIngestionQuota } from '@/lib/ingestion/quota';
import { IngestionUnavailableError } from '@/lib/ingestion/contract';
import { checkRateLimit } from '@/lib/rate-limit';

vi.mock('@/lib/prisma', () => ({ __esModule: true, default: {} }));
vi.mock('@/lib/ingestion/config', () => ({ ingestionConfig: () => ({ mode: 'sync' }) }));
vi.mock('@/lib/rate-limit', () => ({ checkRateLimit: vi.fn() }));

describe('checkIngestionQuota in sync mode', () => {
  it('reports a rate-limit store outage as unavailable, not as throttling', async () => {
    vi.mocked(checkRateLimit).mockResolvedValueOnce({
      allowed: false,
      remaining: 0,
      resetAt: Date.now() + 60_000,
      count: 121,
      unavailable: true,
    });
    await expect(checkIngestionQuota('k', 120, 60_000)).rejects.toBeInstanceOf(
      IngestionUnavailableError
    );
  });

  it('passes ordinary decisions through', async () => {
    const decision = { allowed: false, remaining: 0, resetAt: 1, count: 121 };
    vi.mocked(checkRateLimit).mockResolvedValueOnce(decision);
    await expect(checkIngestionQuota('k', 120, 60_000)).resolves.toBe(decision);
  });
});
