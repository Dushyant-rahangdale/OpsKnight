import { beforeEach, describe, expect, it, vi } from 'vitest';
import prisma from '@/lib/prisma';
import { logAudit } from '@/lib/audit';
import { updatePolicy } from '@/app/(app)/policies/actions';
import { policyRepeatCountError } from '@/components/policies/PolicyRepeatCountInput';

vi.mock('@/lib/escalation/automation-snapshot', () => ({
  lockResponderPolicy: vi.fn(),
  assertResponderPolicySnapshotSafe: vi.fn(),
  bumpResponderPolicyRevision: vi.fn(),
}));
vi.mock('@/lib/rbac', () => ({
  assertAdmin: vi.fn().mockResolvedValue({ id: 'admin-1', role: 'ADMIN' }),
}));
vi.mock('@/lib/audit', () => ({ logAudit: vi.fn(), getDefaultActorId: vi.fn() }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/navigation', () => ({
  redirect: vi.fn((url: string) => {
    throw new Error(`REDIRECT ${url}`);
  }),
}));
vi.mock('@/lib/unique-names', () => ({
  assertEscalationPolicyNameAvailable: vi.fn(async (name: string) => name),
  UniqueNameConflictError: class extends Error {},
}));

const db = prisma as unknown as {
  $transaction: ReturnType<typeof vi.fn>;
  escalationPolicy: { findUnique: ReturnType<typeof vi.fn>; update: ReturnType<typeof vi.fn> };
};

function form(fields: Record<string, string>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
}

beforeEach(() => {
  vi.clearAllMocks();
  db.$transaction.mockImplementation(async (callback: (tx: typeof db) => unknown) => callback(db));
  db.escalationPolicy.findUnique.mockResolvedValue({
    name: 'Payments',
    description: 'Primary',
    repeatCount: 0,
  });
  db.escalationPolicy.update.mockResolvedValue({});
});

describe('updatePolicy repeat count', () => {
  it.each(['', '  ', 'abc', '10', '-1', '1.5'])(
    'refuses %j without saving or auditing',
    async raw => {
      await expect(
        updatePolicy('pol-1', form({ name: 'Payments', description: 'Primary', repeatCount: raw }))
      ).rejects.toThrow('REDIRECT /policies/pol-1?tab=settings&error=invalid-repeat');
      expect(db.escalationPolicy.update).not.toHaveBeenCalled();
      expect(logAudit).not.toHaveBeenCalled();
    }
  );

  it('writes no audit row when nothing changed', async () => {
    await expect(
      updatePolicy('pol-1', form({ name: 'Payments', description: 'Primary', repeatCount: '0' }))
    ).rejects.toThrow('saved=1');
    expect(db.escalationPolicy.update).not.toHaveBeenCalled();
    expect(logAudit).not.toHaveBeenCalled();
  });

  it('reports a policy deleted meanwhile as an error, not as saved', async () => {
    db.escalationPolicy.findUnique.mockResolvedValue(null);
    await expect(
      updatePolicy('pol-1', form({ name: 'Payments', description: 'Primary', repeatCount: '1' }))
    ).rejects.toThrow('This escalation policy no longer exists.');
    expect(logAudit).not.toHaveBeenCalled();
  });

  it('saves only what changed and audits its old and new values', async () => {
    await expect(
      updatePolicy('pol-1', form({ name: 'Payments', description: 'Primary', repeatCount: '3' }))
    ).rejects.toThrow('saved=1');
    expect(db.escalationPolicy.update).toHaveBeenCalledWith({
      where: { id: 'pol-1' },
      data: { repeatCount: 3 },
    });
    expect(logAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'escalation_policy.updated',
        oldValue: { repeatCount: 0 },
        newValue: { repeatCount: 3 },
      })
    );
  });
});

describe('the inline repeat-count rule', () => {
  it('accepts 0 to 9 only', () => {
    expect(policyRepeatCountError('0')).toBeNull();
    expect(policyRepeatCountError('9')).toBeNull();
    for (const bad of ['', '10', '-1', '1.5', 'x'])
      expect(policyRepeatCountError(bad)).not.toBeNull();
  });
});
