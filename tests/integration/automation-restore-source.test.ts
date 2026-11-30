import { afterAll, beforeEach, expect, it } from 'vitest';
import { testPrisma as db, resetDatabase, createTestUser } from '../helpers/test-db';
import { emptySnapshot } from '@/lib/automation/contract';
import { saveDraft, publishVersion } from '@/lib/automation/versioning';

beforeEach(async () => {
  await resetDatabase();
});
afterAll(async () => {
  await db.$disconnect();
});

it('credits a restored version only to the next publish, not every later one', async () => {
  const actor = await createTestUser({ role: 'ADMIN' });
  const service = await db.service.create({ data: { name: 'Restore source' } });
  const publish = (expectedRevision: number, expectedActiveVersionId: string | null) =>
    publishVersion({
      serviceId: service.id,
      actorId: actor.id,
      expectedRevision,
      expectedActiveVersionId,
    });

  let draft = await saveDraft({
    serviceId: service.id,
    actorId: actor.id,
    snapshot: emptySnapshot,
    expectedRevision: 0,
  });
  const v1 = await publish(draft.revision, null);

  draft = await saveDraft({
    serviceId: service.id,
    actorId: actor.id,
    snapshot: emptySnapshot,
    expectedRevision: draft.revision,
    restoredFromVersionId: v1.id,
  });
  const v2 = await publish(draft.revision, v1.id);
  expect(v2.sourceVersionId).toBe(v1.id);

  draft = await saveDraft({
    serviceId: service.id,
    actorId: actor.id,
    snapshot: emptySnapshot,
    expectedRevision: draft.revision,
  });
  const v3 = await publish(draft.revision, v2.id);
  expect(v3.sourceVersionId).toBeNull();
});
