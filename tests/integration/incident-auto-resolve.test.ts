import { beforeEach, describe, expect, it } from 'vitest';
import {
  autoResolveIncidentIfInactive,
  processInactiveIncidentAutoResolve,
} from '@/lib/incidents/auto-resolve';
import { createRunbook } from '@/lib/runbooks/versioning';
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

describeIfRealDB('auto-resolve on inactivity', { timeout: 60_000 }, () => {
  // Rows are written at the real clock; the sweep runs two hours later against a 60 minute window.
  const now = new Date(Date.now() + 120 * MINUTE);
  const recent = new Date(now.getTime() - 10 * MINUTE);

  beforeEach(async () => {
    await resetDatabase();
  });

  async function setup(
    minutes: number | null = 60,
    incident: Parameters<typeof createTestIncident>[2] = {}
  ) {
    const service = await createTestService('Auto resolve', null, {
      autoResolveAfterMinutes: minutes,
    });
    return createTestIncident('Quiet incident', service.id, incident);
  }

  async function stored(id: string) {
    return db.incident.findUniqueOrThrow({
      where: { id },
      select: { status: true, resolutionKind: true, resolvedAt: true },
    });
  }

  it.each(['OPEN', 'ACKNOWLEDGED'] as const)('resolves an inactive %s incident', async status => {
    const incident = await setup(60, { status });

    await expect(processInactiveIncidentAutoResolve(now)).resolves.toEqual({
      resolved: 1,
      candidates: 1,
    });

    expect(await stored(incident.id)).toEqual({
      status: 'RESOLVED',
      resolutionKind: 'AUTO_TIMEOUT',
      resolvedAt: now,
    });
    const event = await db.incidentEvent.findFirst({
      where: { incidentId: incident.id, type: 'AUTO_RESOLVED' },
    });
    expect(event?.message).toBe('Auto-resolved after 1 h of inactivity');
  });

  it('is idempotent: a second sweep finds nothing', async () => {
    await setup();
    await processInactiveIncidentAutoResolve(now);
    await expect(processInactiveIncidentAutoResolve(now)).resolves.toEqual({
      resolved: 0,
      candidates: 0,
    });
  });

  it('leaves services with auto-resolve off alone', async () => {
    const incident = await setup(null);
    await processInactiveIncidentAutoResolve(now);
    expect((await stored(incident.id)).status).toBe('OPEN');
  });

  it('waits for the window after the incident was created', async () => {
    const incident = await setup(60, { createdAt: recent });
    await processInactiveIncidentAutoResolve(now);
    expect((await stored(incident.id)).status).toBe('OPEN');
  });

  it.each(['SNOOZED', 'SUPPRESSED', 'RESOLVED'] as const)('never touches %s', async status => {
    const incident = await setup(60, {
      status,
      ...(status === 'SNOOZED' ? { snoozedUntil: new Date(now.getTime() + MINUTE) } : {}),
    });
    await processInactiveIncidentAutoResolve(now);
    expect((await stored(incident.id)).status).toBe(status);
  });

  it('counts a recent note as activity', async () => {
    const incident = await setup();
    await db.incidentNote.create({
      data: { incidentId: incident.id, content: 'Still digging', createdAt: recent },
    });
    await processInactiveIncidentAutoResolve(now);
    expect((await stored(incident.id)).status).toBe('OPEN');
  });

  it('counts a recent alert as activity', async () => {
    const incident = await setup();
    await db.alert.create({
      data: {
        incidentId: incident.id,
        serviceId: incident.serviceId,
        dedupKey: 'disk-full',
        status: 'TRIGGERED',
        payload: {},
        createdAt: recent,
      },
    });
    await processInactiveIncidentAutoResolve(now);
    expect((await stored(incident.id)).status).toBe('OPEN');
  });

  it('counts a recent timeline entry as activity, but not SLA clock entries', async () => {
    const busy = await setup();
    await db.incidentEvent.create({
      data: { incidentId: busy.id, type: 'ASSIGNMENT', message: 'Reassigned', createdAt: recent },
    });
    const quiet = await setup();
    await db.incidentEvent.create({
      data: {
        incidentId: quiet.id,
        type: 'SLA_WARNING',
        message: 'SLA at risk',
        createdAt: recent,
      },
    });

    await processInactiveIncidentAutoResolve(now);
    expect((await stored(busy.id)).status).toBe('OPEN');
    expect((await stored(quiet.id)).status).toBe('RESOLVED');
  });

  it('skips an incident with a runbook still running, not one whose runbook finished', async () => {
    const user = await createTestUser();
    const runbook = await createRunbook(
      {
        name: 'Restart',
        slug: `restart-${Math.random().toString(36).slice(2, 8)}`,
        description: '',
      },
      user.id
    );
    const running = await setup();
    const finished = await setup();
    for (const [incident, status] of [
      [running, 'RUNNING'],
      [finished, 'SUCCEEDED'],
    ] as const) {
      await db.runbookExecution.create({
        data: {
          runbookId: runbook.id,
          runbookVersionId: runbook.draftVersion.id,
          incidentId: incident.id,
          status,
          deadlineAt: new Date(now.getTime() + MINUTE),
          definitionChecksum: 'auto-resolve',
          createdAt: new Date(Date.now() - 300 * MINUTE),
        },
      });
    }

    await processInactiveIncidentAutoResolve(now);
    expect((await stored(running.id)).status).toBe('OPEN');
    expect((await stored(finished.id)).status).toBe('RESOLVED');
  });

  it('re-checks inside the transaction: activity after selection wins', async () => {
    const incident = await setup();
    await db.incidentNote.create({
      data: { incidentId: incident.id, content: 'Late note', createdAt: recent },
    });
    await expect(autoResolveIncidentIfInactive(incident.id, now)).resolves.toBe('not_eligible');
  });

  it('is not blocked by required custom fields', async () => {
    await db.customField.create({
      data: { name: 'Root cause', key: 'root_cause', type: 'TEXT', required: true },
    });
    const incident = await setup(60, { createdAt: new Date(Date.now() + MINUTE) });
    await processInactiveIncidentAutoResolve(now);
    expect((await stored(incident.id)).status).toBe('RESOLVED');
  });
});
