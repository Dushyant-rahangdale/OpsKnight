import { z } from 'zod/v3';
import { jsonError } from '@/lib/api-response';
import { mapDatabaseError } from '@/lib/api-v2/database-errors';
import { isAppError } from '@/lib/errors';
import { logger } from '@/lib/logger';

/**
 * One error mapping for the emergency and authentication-control routes. Domain refusals are
 * thrown as `Error`s (or small subclasses) whose text is written for the person recovering, so
 * they keep their 403. A database outage is a retryable 503, never mistaken for a refusal or a rate limit, and
 * any other failure is a generic 500 whose detail stays in the log.
 */
export function authControlErrorResponse(
  error: unknown,
  labels: { invalid: string; unavailable: string },
  headers: HeadersInit
) {
  if (error instanceof z.ZodError) return jsonError(labels.invalid, 400, undefined, headers);
  const mapped = mapDatabaseError(error);
  if (isAppError(mapped)) {
    const retryAfter = (mapped.details as { retryAfter?: unknown } | undefined)?.retryAfter;
    return jsonError(
      mapped,
      undefined,
      undefined,
      typeof retryAfter === 'number'
        ? { ...Object.fromEntries(new Headers(headers)), 'Retry-After': String(retryAfter) }
        : headers
    );
  }
  if (isDomainRefusal(error)) return jsonError(error.message, 403, undefined, headers);
  logger.error('auth_control.route_failed', {
    component: 'auth-control',
    error: error instanceof Error ? error.message : String(error),
  });
  return jsonError(labels.unavailable, 500, undefined, headers);
}

/** JavaScript's own runtime failures carry internal text and are never a deliberate refusal. */
const RUNTIME_ERRORS = [TypeError, RangeError, ReferenceError, SyntaxError, EvalError, URIError];

function isDomainRefusal(error: unknown): error is Error {
  return (
    error instanceof Error &&
    !('clientVersion' in error) &&
    !RUNTIME_ERRORS.some(type => error instanceof type)
  );
}
