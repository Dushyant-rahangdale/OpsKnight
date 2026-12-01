import { beforeEach, describe, expect, it } from 'vitest';
import { processEvent } from '@/lib/events';
import { executeIncidentCreation } from '@/lib/incidents/creation';
import { createTestService, resetDatabase, testPrisma as db } from '../helpers/test-db';

const describeIfRealDB =
  process.env.VITEST_USE_REAL_DB === '1' || process.env.CI ? describe : describe.skip;

const HOUR = 3_600_000;

describeIfRealDB('incident recurrence link and auto-reopen', { timeout: 60_000 }, () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  const send = (serviceId: string, key: string, action: 'trigger' | 'resolve') =>
    processEvent(
      {
        event_action: action,
        dedup_key: key,
        payload: { summary: 'Checkout errors', source: 'recurrence-test', severity: 'critical' },
      },
      serviceId,
      'recurrence'
    );

  async function resolvedIncident(serviceId: string, key: string) {
    await send(serviceId, key, 'trigger');
    await send(serviceId, key, 'resolve');
    const incident = await db.incident.findFirstOrThrow({ where: { serviceId } });
    expect(incident.status).toBe('RESOLVED');
    return incident;
  }

  const incidents = (serviceId: string) =>
    db.incident.findMany({ where: { serviceId }, orderBy: { createdAt: 'asc' } });
  const links = () => db.incidentRelationship.findMany({ where: { type: 'RECURRENCE' } });

  it('links a new incident to the one it repeats, with a timeline entry on both', async () => {
    const service = await createTestService('Recurrence');
    const first = await resolvedIncident(service.id, 'k1');

    await send(service.id, 'k1', 'trigger');

    const [, second] = await incidents(service.id);
    expect(second.status).toBe('OPEN');
    expect(await links()).toEqual([
      expect.objectContaining({
        sourceIncidentId: second.id,
        targetIncidentId: first.id,
        decision: 'ACCEPTED',
      }),
    ]);
    const events = await db.incidentEvent.findMany({
      where: { message: { contains: 'ecurre' } },
      select: { incidentId: true, message: true },
    });
    expect(events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          incidentId: second.id,
          message: expect.stringMatching(/^Recurrence of/),
        }),
        expect.objectContaining({
          incidentId: first.id,
          message: expect.stringMatching(/^Recurred as/),
        }),
      ])
    );
  });

  it('does not link to an incident resolved more than 24 h ago', async () => {
    const service = await createTestService('Recurrence old');
    const first = await resolvedIncident(service.id, 'k2');
    await db.incident.update({
      where: { id: first.id },
      data: { resolvedAt: new Date(Date.now() - 25 * HOUR) },
    });

    await send(service.id, 'k2', 'trigger');

    expect(await incidents(service.id)).toHaveLength(2);
    expect(await links()).toEqual([]);
  });

  it('reopens the resolved incident within the service window instead of opening a new one', async () => {
    const service = await createTestService('Auto reopen', null, { autoReopenWindowMinutes: 30 });
    const first = await resolvedIncident(service.id, 'k3');

    const result = await send(service.id, 'k3', 'trigger');

    expect(result.incident?.id).toBe(first.id);
    const all = await incidents(service.id);
    expect(all).toHaveLength(1);
    expect(all[0].status).toBe('OPEN');
    expect(await db.alert.count({ where: { incidentId: first.id } })).toBe(3);
    const reopened = await db.incidentEvent.findFirstOrThrow({
      where: { incidentId: first.id, type: 'REOPENED' },
    });
    expect(reopened.message).toContain('fired again within 30 min of resolution');
    expect(await links()).toEqual([]);
  });

  it('opens and links a new incident when the resolve is older than the auto-reopen window', async () => {
    const service = await createTestService('Auto reopen expired', null, {
      autoReopenWindowMinutes: 30,
    });
    const first = await resolvedIncident(service.id, 'k4');
    await db.incident.update({
      where: { id: first.id },
      data: { resolvedAt: new Date(Date.now() - HOUR) },
    });

    await send(service.id, 'k4', 'trigger');

    expect(await incidents(service.id)).toHaveLength(2);
    expect(await links()).toHaveLength(1);
  });

  it('neither reopens nor links when the trigger was received before the resolution (queued event)', async () => {
    const service = await createTestService('Queued trigger', null, {
      autoReopenWindowMinutes: 30,
    });
    const first = await resolvedIncident(service.id, 'k6');
    const payload = {
      event_action: 'trigger' as const,
      dedup_key: 'k6',
      payload: {
        summary: 'Checkout errors',
        source: 'recurrence-test',
        severity: 'critical' as const,
      },
    };

    // Received a minute before the incident resolved, processed only now.
    await processEvent(payload, service.id, 'recurrence', {
      serviceId: service.id,
      integrationId: 'recurrence',
      integrationType: 'EVENTS_API',
      event: payload,
      providerPayload: payload,
      receivedAt: new Date(first.resolvedAt!.getTime() - 60_000),
    });

    const all = await incidents(service.id);
    expect(all).toHaveLength(2);
    expect(all[0]).toMatchObject({ id: first.id, status: 'RESOLVED' });
    expect(await links()).toEqual([]);
  });

  it('never reopens or links an incident that was held by suppression', async () => {
    const service = await createTestService('Held', null, { autoReopenWindowMinutes: 30 });
    const first = await resolvedIncident(service.id, 'k5');
    await db.incidentSlaPause.create({
      data: {
        incidentId: first.id,
        reason: 'flapping-suppression',
        startedAt: new Date(Date.now() - 60_000),
        endedAt: new Date(),
      },
    });

    await send(service.id, 'k5', 'trigger');

    const all = await incidents(service.id);
    expect(all).toHaveLength(2);
    expect(all[0].status).toBe('RESOLVED');
    expect(await links()).toEqual([]);
  });

  it('scopes the dedup key to the service', async () => {
    const a = await createTestService('Service A', null, { autoReopenWindowMinutes: 30 });
    const b = await createTestService('Service B');
    await resolvedIncident(a.id, 'shared');

    await send(b.id, 'shared', 'trigger');

    expect(await incidents(a.id)).toHaveLength(1);
    expect((await incidents(a.id))[0].status).toBe('RESOLVED');
    expect(await links()).toEqual([]);
  });

  it('links a manual report outside the 30 min manual reopen window', async () => {
    const service = await createTestService('Manual');
    const old = await db.incident.create({
      data: {
        title: 'Earlier report',
        serviceId: service.id,
        dedupKey: 'manual-key',
        status: 'RESOLVED',
        resolvedAt: new Date(Date.now() - 2 * HOUR),
      },
    });

    const result = await executeIncidentCreation({
      title: 'Same again',
      serviceId: service.id,
      urgency: 'HIGH',
      dedupKey: 'manual-key',
      source: 'REST_API',
    });

    expect(result.outcome).toBe('CREATED');
    expect(await links()).toEqual([
      expect.objectContaining({ sourceIncidentId: result.id, targetIncidentId: old.id }),
    ]);
  });
});
