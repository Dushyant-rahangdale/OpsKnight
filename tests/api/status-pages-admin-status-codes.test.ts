import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { Prisma } from '@prisma/client';
import { AuthorizationError } from '@/lib/authorization';

const m = vi.hoisted(() => ({
  assertAdmin: vi.fn(),
  findMany: vi.fn(),
  createStatusPage: vi.fn(),
  makeDefaultStatusPage: vi.fn(),
}));

vi.mock('@/lib/prisma', () => ({ default: { statusPage: { findMany: m.findMany } } }));
vi.mock('@/lib/rbac', () => ({ assertAdmin: m.assertAdmin }));
vi.mock('@/lib/audit', () => ({ logAudit: vi.fn() }));
vi.mock('@/lib/status-pages/admin', () => ({
  createStatusPage: m.createStatusPage,
  makeDefaultStatusPage: m.makeDefaultStatusPage,
  deleteStatusPage: vi.fn(),
  StatusPageAdminError: class StatusPageAdminError extends Error {},
  MAX_STATUS_PAGES: 2,
}));

import * as pages from '@/app/api/settings/status-pages/route';
import * as makeDefault from '@/app/api/settings/status-pages/[pageId]/make-default/route';

const post = () =>
  new NextRequest('http://localhost/api/settings/status-pages', {
    method: 'POST',
    body: JSON.stringify({ name: 'Acme', slug: 'acme' }),
  });

describe('status page admin routes answer with accurate status codes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    m.assertAdmin.mockResolvedValue({ id: 'admin_1' });
  });

  it('reports a database failure on list as 500, not 403', async () => {
    m.findMany.mockRejectedValue(new Error('connection reset'));
    expect((await pages.GET()).status).toBe(500);
  });

  it('keeps 403 for a non-admin on list, create and make-default', async () => {
    m.assertAdmin.mockRejectedValue(new AuthorizationError('Unauthorized. Admin access required.', 'admin.manage' as never));
    expect((await pages.GET()).status).toBe(403);
    expect((await pages.POST(post())).status).toBe(403);
    const res = await makeDefault.POST(new Request('http://localhost'), {
      params: Promise.resolve({ pageId: 'sp_1' }),
    });
    expect(res.status).toBe(403);
  });

  it('answers 409 with a clear message for a duplicate slug', async () => {
    m.createStatusPage.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
        code: 'P2002',
        clientVersion: 'test',
      })
    );
    const res = await pages.POST(post());
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe('A status page with this slug already exists.');
  });
});
