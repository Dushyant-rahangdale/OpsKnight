// @vitest-environment node
import { decode as legacyDecode, encode as legacyEncode } from 'next-auth/jwt';
import { describe, expect, it } from 'vitest';
import { customJwtDecode, customJwtEncode } from '@/lib/auth-jwt-encoder';

describe('auth JWT session identity', () => {
  const secret = 'test-only-session-identity-secret-with-sufficient-length';

  it.each(['', 'session-cookie'])(
    'reads and writes legacy JWE cookies with salt %j',
    async salt => {
      const token = { name: 'Existing session' };
      const legacy = await legacyEncode({ token, secret, salt, maxAge: 3600 });
      const decoded = await customJwtDecode({ token: legacy, secret, salt });
      expect(decoded).toMatchObject(token);
      const upgraded = await customJwtEncode({ token: decoded ?? {}, secret, salt });
      expect(await legacyDecode({ token: upgraded, secret, salt })).toMatchObject({
        ...token,
        exp: decoded?.exp,
        jti: decoded?.jti,
      });
    }
  );

  it('preserves jti across refresh/re-encode cycles', async () => {
    const first = await customJwtEncode({
      token: { sub: 'user-1', sessionExpiresAt: Math.floor(Date.now() / 1000) + 3600 },
      secret,
      maxAge: 3600,
    });
    const decodedFirst = await customJwtDecode({ token: first, secret });
    expect(decodedFirst?.jti).toBeTruthy();

    const second = await customJwtEncode({
      token: decodedFirst ?? {},
      secret,
      maxAge: 3600,
    });
    const decodedSecond = await customJwtDecode({ token: second, secret });

    expect(decodedSecond?.jti).toBe(decodedFirst?.jti);
  });

  it('refuses to preserve malformed or oversized session identifiers', async () => {
    const encoded = await customJwtEncode({
      token: {
        sub: 'user-1',
        jti: 'x',
        sessionExpiresAt: Math.floor(Date.now() / 1000) + 3600,
      },
      secret,
      maxAge: 3600,
    });
    const decoded = await customJwtDecode({ token: encoded, secret });

    expect(decoded?.jti).toBeTruthy();
    expect(decoded?.jti).not.toBe('x');
  });
});
