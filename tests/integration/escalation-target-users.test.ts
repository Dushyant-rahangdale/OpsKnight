import { afterAll, beforeEach, expect, it } from 'vitest';
import { testPrisma as db, resetDatabase, createTestUser } from '../helpers/test-db';
import { PEOPLE_ONLY_USER_WHERE, SERVICE_ACCOUNT_DOMAIN } from '@/lib/service-account-identity';

beforeEach(async () => {
  await resetDatabase();
});
afterAll(() => db.$disconnect());

it('offers people, never service accounts, as escalation step targets', async () => {
  // Alphabetically first, so it used to become a new step's default target.
  await createTestUser({
    name: 'Aaa CI bot',
    email: `ci-bot@${SERVICE_ACCOUNT_DOMAIN.toUpperCase()}`,
    role: 'RESPONDER',
  });
  const person = await createTestUser({ name: 'Bea Responder', role: 'RESPONDER' });

  const users = await db.user.findMany({
    where: { status: 'ACTIVE', role: { in: ['ADMIN', 'RESPONDER'] }, ...PEOPLE_ONLY_USER_WHERE },
    select: { id: true },
    orderBy: { name: 'asc' },
  });
  expect(users).toEqual([{ id: person.id }]);
});
