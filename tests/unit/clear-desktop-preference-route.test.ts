import { describe, expect, it, vi } from 'vitest';
import { GET } from '@/app/clear-desktop-preference/route';

vi.mock('@/lib/app-url', () => ({
  getAppUrl: vi.fn().mockResolvedValue('https://ops.example.com'),
}));

describe('GET /clear-desktop-preference', () => {
  it('expires the prefer-desktop cookie and redirects to the mobile home on the app URL', async () => {
    const response = await GET();
    expect(response.status).toBe(307);
    // Uses the shared resolver (settings, NEXT_PUBLIC_APP_URL, NEXTAUTH_URL), not NEXTAUTH_URL alone.
    expect(response.headers.get('location')).toBe('https://ops.example.com/m');
    const setCookie = response.headers.get('set-cookie') ?? '';
    expect(setCookie).toMatch(/prefer-desktop=;/);
    expect(setCookie).toMatch(/Expires=Thu, 01 Jan 1970|Max-Age=0/i);
  });
});
