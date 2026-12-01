import { describe, expect, it, vi } from 'vitest';
import type { AuthorizationActor } from '@/lib/authorization-policy';

vi.mock('@/lib/prisma', () => ({
  default: {
    $transaction: vi.fn(async () => {
      throw new Error('database reached');
    }),
  },
}));

import { createBusinessService } from '@/lib/business-services/commands';

const actor = (role: AuthorizationActor['role']): AuthorizationActor => ({
  id: `user-${role}`,
  role,
  status: 'ACTIVE',
  teamIds: ['team-1'],
});
const input = { name: 'Checkout', memberServiceIds: [], autoPublishStatusUpdates: true };

describe('automatic status updates', () => {
  it('cannot be switched on by a responder, who has no status-page rights', async () => {
    await expect(
      createBusinessService(input, { actor: actor('RESPONDER'), source: 'API' })
    ).rejects.toMatchObject({ code: 'AUTHORIZATION_DENIED' });
  });

  it('can be switched on by someone who manages status pages', async () => {
    await expect(
      createBusinessService(input, { actor: actor('ADMIN'), source: 'API' })
    ).rejects.toThrow('database reached');
  });
});
