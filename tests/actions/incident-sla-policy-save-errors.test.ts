import { describe, expect, it, vi } from 'vitest';
import { AppError } from '@/lib/errors/app-error';

const mocks = vi.hoisted(() => ({ save: vi.fn(), loggerError: vi.fn() }));

vi.mock('@/lib/prisma', () => ({ default: {} }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/logger', () => ({ logger: { error: mocks.loggerError, warn: vi.fn() } }));
vi.mock('@/lib/incident-sla/policy-config', () => ({
  IncidentResponsePolicyError: class IncidentResponsePolicyError extends Error {},
  saveIncidentSlaPolicy: mocks.save,
}));

import { saveIncidentSlaPolicyAction } from '@/app/(app)/settings/incident-sla/actions';

describe('saveIncidentSlaPolicyAction service-scope errors', () => {
  it('reports a service authorization failure as UNAUTHORIZED, not UNEXPECTED', async () => {
    mocks.save.mockRejectedValueOnce(
      new AppError({ code: 'SERVICE_ACCESS_DENIED', userMessage: 'Unauthorized.' })
    );
    await expect(saveIncidentSlaPolicyAction({})).resolves.toEqual(
      expect.objectContaining({ ok: false, code: 'UNAUTHORIZED' })
    );
    expect(mocks.loggerError).not.toHaveBeenCalled();
  });

  it('reports a missing service as NOT_FOUND', async () => {
    mocks.save.mockRejectedValueOnce(
      new AppError({ code: 'SERVICE_NOT_FOUND', userMessage: 'Service not found' })
    );
    await expect(saveIncidentSlaPolicyAction({})).resolves.toEqual(
      expect.objectContaining({ ok: false, code: 'NOT_FOUND' })
    );
  });
});
