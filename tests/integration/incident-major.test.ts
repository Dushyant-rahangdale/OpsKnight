import { beforeEach, describe, expect, it } from 'vitest';
import { runSerializableTransaction } from '@/lib/db-utils';
import { setMajorIncident, type SetMajorIncidentInput } from '@/lib/incidents/major';
import { processInactiveIncidentAutoResolve } from '@/lib/incidents/auto-resolve';
import { processIncidentUpdateReminders } from '@/lib/incidents/update-reminder';
import {
  createTestIncident,
  createTestService,
  createTestUser,
  resetDatabase,
  testPrisma as db,
} from '../helpers/test-db';

const describeIfRealDB =
  process.env.VITEST_USE_REAL_DB === '1' || process.env.CI ? describe : describe.skip;

const MINUTE = 60_000;

describeIfRealDB('major incident declaration', { timeout: 60_000 }, () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  async function setup(overrides: Parameters<typeof createTestIncident>[2] = {}) {
    const actor = await createTestUser({ name: 'Dana', role: 'RESPONDER' });
    const service = await createTestService('Major', null, {
      autoResolveAfterMinutes: 30,
      updateReminderMinutes: 10,
    });
    const incident = await createTestIncident('Checkout down', service.id, {
      priority: 'P3',
      urgency: 'LOW',
      ...overrides,
    });
    return { actor, incident };
  }

  const run = (input: Omit<SetMajorIncidentInput, 'source'>) =>
    runSerializableTransaction(tx => setMajorIncident(tx, { source: 'UI', ...input }));

  const sideEffects = (incidentId: string) =>
    db.backgroundJob
      .findMany({ where: { payload: { path: ['incidentId'], equals: incidentId } } })
      .then(jobs =>
        jobs.map(job => (job.payload as { effect: string; actorId?: string }).effect).sort()
      );

  it('declares once: urgency HIGH, priority P1, timeline, one audit, notification without the actor', async () => {
    const { actor, incident } = await setup();

    const first = await run({
      incidentId: incident.id,
      major: true,
      actor: { id: actor.id, name: 'Dana' },
    });
    const second = await run({
      incidentId: incident.id,
      major: true,
      actor: { id: actor.id, name: 'Dana' },
    });

    expect(first).toMatchObject({ changed: true, major: true });
    expect(second).toMatchObject({ changed: false, major: true });
    const stored = await db.incident.findUniqueOrThrow({ where: { id: incident.id } });
    expect(stored).toMatchObject({
      urgency: 'HIGH',
      priority: 'P1',
      majorDeclaredById: actor.id,
    });
    expect(stored.majorDeclaredAt).toBeInstanceOf(Date);
    const messages = (await db.incidentEvent.findMany({ where: { incidentId: incident.id } })).map(
      event => event.message
    );
    expect(messages).toEqual(
      expect.arrayContaining([
        'Declared a major incident by Dana',
        'Urgency updated to HIGH (major incident declared)',
        'Priority updated to P1 (major incident declared)',
      ])
    );
    expect(messages.filter(message => message.startsWith('Declared'))).toHaveLength(1);
    expect(
      await db.auditLog.count({
        where: { action: 'incident.major_declared', entityId: incident.id },
      })
    ).toBe(1);
    const effects = await sideEffects(incident.id);
    expect(effects).toContain('MAJOR_INCIDENT_DECLARED_NOTIFICATION');
    const notification = await db.backgroundJob.findFirstOrThrow({
      where: { payload: { path: ['effect'], equals: 'MAJOR_INCIDENT_DECLARED_NOTIFICATION' } },
    });
    expect((notification.payload as { actorId?: string }).actorId).toBe(actor.id);
  });

  it('sets the commander when asked', async () => {
    const { actor, incident } = await setup();

    const result = await run({
      incidentId: incident.id,
      major: true,
      actor: { id: actor.id, name: 'Dana' },
      commanderUserId: actor.id,
    });

    expect(result.commander).toMatchObject({ roleKey: 'COMMANDER', userId: actor.id });
    expect(
      await db.incidentRoleAssignment.findFirst({
        where: { incidentId: incident.id, roleKey: 'COMMANDER' },
      })
    ).toMatchObject({ userId: actor.id });
  });

  it('refuses to declare a resolved incident', async () => {
    const { actor, incident } = await setup({ status: 'RESOLVED', resolvedAt: new Date() });
    await expect(
      run({ incidentId: incident.id, major: true, actor: { id: actor.id } })
    ).rejects.toMatchObject({ code: 'INCIDENT_INVALID_TRANSITION' });
  });

  it('stands down, keeping priority and urgency', async () => {
    const { actor, incident } = await setup();
    await run({ incidentId: incident.id, major: true, actor: { id: actor.id } });

    const result = await run({ incidentId: incident.id, major: false, actor: { id: actor.id } });

    expect(result).toMatchObject({ changed: true, major: false, majorDeclaredAt: null });
    expect(await db.incident.findUniqueOrThrow({ where: { id: incident.id } })).toMatchObject({
      urgency: 'HIGH',
      priority: 'P1',
      majorDeclaredAt: null,
      majorDeclaredById: null,
    });
    await expect(
      run({ incidentId: incident.id, major: false, actor: { id: actor.id } })
    ).resolves.toMatchObject({ changed: false });
  });

  it('is never auto-resolved and always gets update reminders', async () => {
    const { actor, incident } = await setup({ priority: 'P4' });
    await run({ incidentId: incident.id, major: true, actor: { id: actor.id } });
    // Lowered by hand after declaring: still major, so still reminded.
    await db.incident.update({ where: { id: incident.id }, data: { priority: 'P4' } });
    const later = new Date(Date.now() + 120 * MINUTE);

    await expect(processInactiveIncidentAutoResolve(later)).resolves.toEqual({
      resolved: 0,
      candidates: 0,
    });
    await expect(processIncidentUpdateReminders(later)).resolves.toMatchObject({ sent: 1 });
    expect((await db.incident.findUniqueOrThrow({ where: { id: incident.id } })).status).toBe(
      'OPEN'
    );
  });
});
