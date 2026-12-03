import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveUserActor } from '@/lib/authorization-actors';
import { serviceHealthBrief } from '@/lib/intelligence/helpers/service-health';
import { serviceTuningSuggestions } from '@/lib/intelligence/helpers/service-tuning';
import { serviceSetupSuggestionsBrief } from '@/lib/intelligence/helpers/service-setup-suggestions';
import { businessServiceStatusNarrative } from '@/lib/intelligence/helpers/business-service-narrative';
import { businessServiceMemberSuggestions } from '@/lib/intelligence/helpers/business-service-modelling';
import {
  createTestIncident,
  createTestService,
  createTestTeam,
  createTestUser,
  resetDatabase,
  testPrisma as db,
} from '../../helpers/test-db';

// Helpers on, no model: every result is the deterministic facts alone.
vi.mock('@/lib/intelligence/helpers/on-demand', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/intelligence/helpers/on-demand')>()),
  opsHelpersOn: async () => true,
  phraseOnDemand: async () => null,
}));

beforeEach(async () => {
  if (!new URL(process.env.DATABASE_URL ?? '').pathname.endsWith('_test'))
    throw new Error('Dedicated test DB required');
  await resetDatabase();
});

async function world() {
  const mine = await createTestTeam('Checkout');
  const others = await createTestTeam('Payroll');
  const user = await createTestUser({ role: 'USER', name: 'Responder' });
  await db.teamMember.create({ data: { userId: user.id, teamId: mine.id, role: 'MEMBER' } });
  const own = await createTestService('Checkout API', mine.id, { name: 'Checkout API' });
  const secretPolicy = await db.escalationPolicy.create({
    data: { name: 'Secret payroll policy' },
  });
  const hidden = await createTestService('Payroll API', others.id, {
    name: 'Payroll API',
    escalationPolicyId: secretPolicy.id,
  });
  await createTestIncident('Payroll outage', hidden.id, { status: 'OPEN' });
  const hiddenStore = await db.businessService.create({
    data: {
      name: 'Payroll portal',
      ownerTeamId: others.id,
      members: { create: [{ serviceId: hidden.id }] },
    },
  });
  const actor = (await resolveUserActor(user.id))!;
  return { actor, own, hidden, hiddenStore };
}

describe('service and business-service helpers respect read scope', () => {
  it('returns nothing about a service or business service the viewer cannot open', async () => {
    const { actor, hidden, hiddenStore } = await world();
    expect(await serviceHealthBrief(actor, hidden.id)).toBeNull();
    expect(await serviceTuningSuggestions(actor, hidden.id)).toBeNull();
    expect(await serviceSetupSuggestionsBrief(actor, hidden.id)).toBeNull();
    expect(await businessServiceStatusNarrative(actor, hiddenStore.id)).toBeNull();
    expect(await businessServiceMemberSuggestions(actor, hiddenStore.id)).toBeNull();
  });

  it('briefs a readable service and never suggests a setup from a hidden one', async () => {
    const { actor, own } = await world();
    const brief = await serviceHealthBrief(actor, own.id);
    expect(brief?.detail).toContain('Checkout API');
    expect(brief?.links?.[0]?.href).toContain(`/services/${own.id}`);
    const setup = await serviceSetupSuggestionsBrief(actor, own.id);
    expect(JSON.stringify(setup ?? {})).not.toMatch(/Secret payroll policy|Payroll API/);
    const tuning = await serviceTuningSuggestions(actor, own.id);
    expect(tuning?.detail).toMatch(/not enough|fewer than/i);
  });

  it('suggests members only through dependencies the viewer can see', async () => {
    const { actor, own, hidden } = await world();
    const teamId = own.teamId!;
    const cache = await createTestService('Session cache', teamId, { name: 'Session cache' });
    const vault = await createTestService('Token vault', teamId, { name: 'Token vault' });
    const ledger = await createTestService('Ledger DB', teamId, { name: 'Ledger DB' });
    const store = await db.businessService.create({
      data: {
        name: 'Checkout',
        ownerTeamId: teamId,
        // Health tracks one hop, so only services two hops up are new coverage.
        dependencyHopDepth: 1,
        members: { create: [{ serviceId: own.id, critical: true }] },
      },
    });
    const edge = (downstreamServiceId: string, upstreamServiceId: string) => ({
      downstreamServiceId,
      upstreamServiceId,
      origin: 'DECLARED' as const,
      evidence: {},
    });
    // Checkout API -> Session cache -> Token vault (visible); Checkout API -> Payroll API (hidden) -> Ledger DB.
    await db.serviceDependency.createMany({
      data: [
        edge(own.id, cache.id),
        edge(cache.id, vault.id),
        edge(own.id, hidden.id),
        edge(hidden.id, ledger.id),
      ],
    });
    const result = await businessServiceMemberSuggestions(actor, store.id);
    const text = JSON.stringify(result ?? {});
    expect(text).toContain('Token vault');
    // Session cache is one hop up, already tracked; Ledger DB is only reachable through a hidden service.
    expect(result?.detail).not.toContain('Session cache:');
    expect(text).not.toMatch(/Ledger DB|Payroll API/);
  });
});
