import { describe, expect, it, vi } from 'vitest';
import bcrypt from 'bcryptjs';

vi.mock('next/cache', () => ({ unstable_cache: (fn: unknown) => fn, revalidateTag: vi.fn() }));

import { spendPasswordCheckTime } from '@/lib/auth';

describe('login timing for unknown accounts', () => {
  it('runs a bcrypt comparison at the production cost', async () => {
    const compare = vi.spyOn(bcrypt, 'compare');
    await spendPasswordCheckTime('guess');
    expect(compare).toHaveBeenCalledTimes(1);
    expect(String(compare.mock.calls[0]![1])).toMatch(/^\$2[aby]\$12\$/);
  });
});
