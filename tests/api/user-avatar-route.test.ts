import { describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

vi.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: {
    userAvatar: {
      findUnique: vi
        .fn()
        .mockResolvedValue({ data: new Uint8Array([1, 2]), mimeType: 'image/png' }),
    },
  },
}));

import { GET } from '@/app/api/users/[id]/avatar/route';

describe('GET /api/users/[id]/avatar', () => {
  it('lets only the browser cache an avatar, never a shared cache or CDN', async () => {
    const response = await GET(new NextRequest('http://localhost/api/users/u1/avatar'), {
      params: Promise.resolve({ id: 'u1' }),
    });
    expect(response.headers.get('Cache-Control')).toMatch(/^private,/);
  });
});
