import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppRole } from '@/lib/authorization';
import { INTELLIGENCE_SETTINGS_DEFAULTS } from '@/lib/intelligence/contract';
import { resolveEffectivePolicy } from '@/lib/intelligence/settings/service';
import {
  createTestService,
  createTestUser,
  resetDatabase,
  testPrisma as db,
} from '../../helpers/test-db';

const session = vi.hoisted(() => ({ user: null as { id: string; role: string } | null }));
vi.mock('@/lib/rbac', async () => {
  const authorization = await import('@/lib/authorization');
  return {
    assertCapability: async (capability: string) => {
      const user = session.user;
      if (!user || !authorization.hasCapability(user.role as AppRole, capability as never)) {
        throw new authorization.AuthorizationError('Unauthorized.', capability as never);
      }
      return user;
    },
  };
});
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

import { saveServiceIntelligenceAction } from '@/app/(app)/settings/intelligence/services/actions';
import { getNoiseControlPolicy } from '@/lib/intelligence/noise-controls/manage';

const initial = { message: '', ok: false };
const form = (values: Record<string, string | boolean | number>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) {
    if (value === true) data.set(key, 'on');
    else if (value !== false) data.set(key, String(value));
  }
  return data;
};

beforeEach(async () => {
  if (!new URL(process.env.DATABASE_URL ?? '').pathname.endsWith('_test'))
    throw new Error('Dedicated test DB required');
  await resetDatabase();
  session.user = null;
});

async function world() {
  const admin = await createTestUser({ role: 'ADMIN' });
  await db.intelligenceSettings.create({
    data: { id: 'default', ...INTELLIGENCE_SETTINGS_DEFAULTS, enabled: true },
  });
  const service = await createTestService('Card');
  session.user = { id: admin.id, role: 'ADMIN' };
  return { service };
}

describe('saveServiceIntelligenceAction', () => {
  it('applies suggestions and noise controls together', async () => {
    const { service } = await world();
    const result = await saveServiceIntelligenceAction(
      initial,
      form({
        serviceId: service.id,
        mode: 'SHADOW',
        noiseMode: 'SHADOW',
        expectedHeadVersion: 0,
        expectedNoiseRevision: 0,
      })
    );
    expect(result.ok).toBe(true);
    expect((await resolveEffectivePolicy(service.id)).mode).toBe('SHADOW');
    expect((await getNoiseControlPolicy(service.id)).mode).toBe('SHADOW');
  });

  it('applies neither half when one fails', async () => {
    const { service } = await world();
    // Noise ON without watch-only evidence is refused, so the suggestions change must roll back too.
    const result = await saveServiceIntelligenceAction(
      initial,
      form({
        serviceId: service.id,
        mode: 'SHADOW',
        noiseMode: 'ON',
        expectedHeadVersion: 0,
        expectedNoiseRevision: 0,
      })
    );
    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/Nothing was saved/);
    expect((await resolveEffectivePolicy(service.id)).source).toBe('default');
    expect((await getNoiseControlPolicy(service.id)).revision).toBe(0);
    expect(await db.intelligencePolicy.count({ where: { serviceId: service.id } })).toBe(0);
  });

  it('refuses a stale noise revision without publishing the suggestions half', async () => {
    const { service } = await world();
    const result = await saveServiceIntelligenceAction(
      initial,
      form({
        serviceId: service.id,
        mode: 'SUGGEST',
        noiseMode: 'SHADOW',
        expectedHeadVersion: 0,
        expectedNoiseRevision: 5,
      })
    );
    expect(result.ok).toBe(false);
    expect((await resolveEffectivePolicy(service.id)).source).toBe('default');
  });

  it('is refused for a non-admin', async () => {
    const { service } = await world();
    session.user = { id: 'x', role: 'RESPONDER' };
    const result = await saveServiceIntelligenceAction(
      initial,
      form({
        serviceId: service.id,
        mode: 'SHADOW',
        noiseMode: 'SHADOW',
        expectedHeadVersion: 0,
        expectedNoiseRevision: 0,
      })
    );
    expect(result.ok).toBe(false);
    expect((await getNoiseControlPolicy(service.id)).revision).toBe(0);
  });
});
