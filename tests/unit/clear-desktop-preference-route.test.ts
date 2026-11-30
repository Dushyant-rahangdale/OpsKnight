import { describe, expect, it } from 'vitest';
import { GET } from '@/app/clear-desktop-preference/route';

describe('GET /clear-desktop-preference', () => {
  it('expires the prefer-desktop cookie and redirects to the mobile home', async () => {
    const response = await GET();
    expect(response.status).toBe(307);
    expect(new URL(response.headers.get('location')!).pathname).toBe('/m');
    const setCookie = response.headers.get('set-cookie') ?? '';
    expect(setCookie).toMatch(/prefer-desktop=;/);
    expect(setCookie).toMatch(/Expires=Thu, 01 Jan 1970|Max-Age=0/i);
  });
});
