import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthorizationActor } from '@/lib/authorization-policy';

const count = vi.hoisted(() => vi.fn());
vi.mock('@/lib/prisma', () => ({
  default: {
    $transaction: vi.fn(async (run: (tx: unknown) => unknown) =>
      run({ businessService: { count } })
    ),
  },
}));

import { createBusinessService } from '@/lib/business-services/commands';

const actor = (role: AuthorizationActor['role']): AuthorizationActor => ({
  id: `user-${role}`,
  role,
  status: 'ACTIVE',
  teamIds: ['team-1'],
});
const input = { name: 'Checkout', memberServiceIds: [], dependsOnBusinessServiceIds: ['bs-1'] };

beforeEach(() => count.mockReset().mockResolvedValue(0));

describe('supporting business service visibility check', () => {
  it('adds no scope filter for a global reader, whose empty scope would drop the whole OR', async () => {
    await createBusinessService(input, { actor: actor('ADMIN'), source: 'API' }).catch(() => null);
    const and = count.mock.calls[0][0].where.AND as Array<Record<string, unknown>>;
    expect(and).toEqual([{ id: { in: ['bs-1'] } }]);
  });
});
