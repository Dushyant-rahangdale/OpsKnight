import { describe, expect, it } from 'vitest';
import {
  maintenanceScheduleReadWhere,
  maintenanceWindowReadWhere,
} from '@/lib/api-v2/maintenance-windows';
import type { AuthorizationActor } from '@/lib/authorization-policy';

const user: AuthorizationActor = { id: 'u1', role: 'USER', status: 'ACTIVE', teamIds: ['t1'] };
const admin: AuthorizationActor = { ...user, role: 'ADMIN', teamIds: [] };

describe('maintenance read filters', () => {
  it('lets global readers see windows and schedules with no services left', () => {
    expect(maintenanceWindowReadWhere(admin)).toEqual({});
    expect(maintenanceScheduleReadWhere(admin)).toEqual({});
  });

  it('keeps scoped readers limited to their teams’ services', () => {
    const scoped = { services: { some: { service: { teamId: { in: ['t1'] } } } } };
    expect(maintenanceWindowReadWhere(user)).toEqual(scoped);
    expect(maintenanceScheduleReadWhere(user)).toEqual(scoped);
  });
});
