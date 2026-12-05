import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthorizationActor } from '@/lib/authorization-policy';

const { serviceFindMany, userFindMany, getAllTemplatesMock, getPermissionsMock, getActorMock } =
  vi.hoisted(() => ({
    serviceFindMany: vi.fn().mockResolvedValue([{ id: 'srv-1', name: 'Team One DB' }]),
    userFindMany: vi.fn().mockResolvedValue([{ id: 'u-1', name: 'Responder One' }]),
    getAllTemplatesMock: vi.fn().mockResolvedValue([]),
    getPermissionsMock: vi.fn(),
    getActorMock: vi.fn(),
  }));

vi.mock('@/lib/prisma', () => ({
  default: {
    service: { findMany: serviceFindMany },
    user: { findMany: userFindMany },
  },
}));

vi.mock('@/lib/rbac', () => ({
  getUserPermissions: getPermissionsMock,
  getCurrentAuthorizationActor: getActorMock,
}));

vi.mock('@/lib/access/server', () => ({
  requirePageAccess: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('@/app/(app)/incidents/template-actions', () => ({
  getAllTemplates: getAllTemplatesMock,
  createTemplateAction: vi.fn(),
}));

import { loadTemplateEditorOptions } from '@/lib/incidents/template-editor-options';
import TemplatesPage from '@/app/(app)/incidents/templates/page';

const actor = (role: AuthorizationActor['role'], teamIds: string[] = []): AuthorizationActor => ({
  id: 'user-1',
  role,
  status: 'ACTIVE',
  teamIds,
});

describe('incident template editor service scoping', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('scopes service options to the viewer teams for scoped users', async () => {
    const result = await loadTemplateEditorOptions(actor('USER', ['team-a']));

    expect(serviceFindMany).toHaveBeenCalledWith({
      where: { teamId: { in: ['team-a'] } },
      orderBy: { name: 'asc' },
      select: { id: true, name: true },
    });
    expect(result.services).toEqual([{ id: 'srv-1', name: 'Team One DB' }]);
  });

  it('skips loading service and user editor options for read-only template viewers', async () => {
    getPermissionsMock.mockResolvedValue({
      id: 'viewer-1',
      role: 'USER',
      isResponderOrAbove: false,
    });

    await TemplatesPage();

    expect(getAllTemplatesMock).toHaveBeenCalledWith('viewer-1', false);
    expect(getActorMock).not.toHaveBeenCalled();
    expect(serviceFindMany).not.toHaveBeenCalled();
    expect(userFindMany).not.toHaveBeenCalled();
  });

  it('loads scoped editor options on TemplatesPage when the viewer can manage templates', async () => {
    getPermissionsMock.mockResolvedValue({
      id: 'resp-1',
      role: 'RESPONDER',
      isResponderOrAbove: true,
    });
    getActorMock.mockResolvedValue(actor('USER', ['team-b']));

    await TemplatesPage();

    expect(getActorMock).toHaveBeenCalledTimes(1);
    expect(serviceFindMany).toHaveBeenCalledWith({
      where: { teamId: { in: ['team-b'] } },
      orderBy: { name: 'asc' },
      select: { id: true, name: true },
    });
  });
});
