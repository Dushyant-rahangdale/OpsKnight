import { describe, expect, it } from 'vitest';
import { z } from 'zod/v3';
import { AppError } from '@/lib/errors';
import { authControlErrorResponse } from '@/lib/auth-control/route-errors';

const labels = { invalid: 'Invalid request.', unavailable: 'Unavailable.' };
const respond = (error: unknown) =>
  authControlErrorResponse(error, labels, { 'Cache-Control': 'no-store' });

describe('auth-control route errors', () => {
  it('keeps 403 and the written message for a deliberate refusal', async () => {
    const res = respond(new Error('Emergency session expired.'));
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe('Emergency session expired.');
  });

  it('answers 400 for invalid input', () => {
    expect(respond(new z.ZodError([])).status).toBe(400);
  });

  it('hides runtime faults behind a generic 500', async () => {
    const res = respond(new TypeError("Cannot read properties of undefined (reading 'id')"));
    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe('Unavailable.');
  });

  it('reports a database outage as a retryable 503 with Retry-After', () => {
    const res = respond(new AppError({ code: 'DATABASE_UNAVAILABLE', details: { retryAfter: 5 } }));
    expect(res.status).toBe(503);
    expect(res.headers.get('Retry-After')).toBe('5');
    expect(res.headers.get('Cache-Control')).toBe('no-store');
  });

  it('answers a busy verification lane with 429', () => {
    const res = respond(new AppError({ code: 'RATE_LIMIT_EXCEEDED', details: { retryAfter: 2 } }));
    expect(res.status).toBe(429);
  });
});
