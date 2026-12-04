import { NextRequest } from 'next/server';
import { z } from 'zod/v4';
import { jsonError, jsonOk } from '@/lib/api-response';
import { CAPABILITIES, hasCapability } from '@/lib/authorization';
import { requestAutoInvestigationRerun } from '@/lib/intelligence/auto-investigation/rerun';
import { logger } from '@/lib/logger';
import { checkRateLimit } from '@/lib/rate-limit';
import { getCurrentAuthorizationActor } from '@/lib/rbac';

const NO_STORE = { 'Cache-Control': 'no-store' };
const MAX_BODY_BYTES = 256;
const idSchema = z.string().trim().regex(/^[a-z0-9_-]{4,64}$/i);
const emptyBodySchema = z.object({}).strict();

type Context = { params: Promise<{ id: string }> };

function sameOrigin(request: NextRequest): boolean {
  const site = request.headers.get('sec-fetch-site');
  return !site || site === 'same-origin' || site === 'none';
}

export async function POST(request: NextRequest, context: Context) {
  if (!sameOrigin(request)) {
    return jsonError('Cross-site request refused', 403, undefined, NO_STORE);
  }
  const actor = await getCurrentAuthorizationActor();
  if (!actor || actor.status !== 'ACTIVE' || actor.apiKey) {
    return jsonError('Forbidden', 403, undefined, NO_STORE);
  }
  if (!hasCapability(actor.role, CAPABILITIES.INTELLIGENCE_MANAGE)) {
    return jsonError('Forbidden', 403, undefined, NO_STORE);
  }

  const { id: rawId } = await context.params;
  const id = idSchema.safeParse(rawId);
  if (!id.success) {
    return jsonError('Invalid incident id', 400, undefined, NO_STORE);
  }

  const contentLength = Number(request.headers.get('content-length') ?? 0);
  if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
    return jsonError('Payload too large', 413, undefined, NO_STORE);
  }
  try {
    const raw = await request.text();
    if (Buffer.byteLength(raw, 'utf8') > MAX_BODY_BYTES) {
      return jsonError('Payload too large', 413, undefined, NO_STORE);
    }
    if (raw.trim().length > 0) {
      const parsed = emptyBodySchema.safeParse(JSON.parse(raw));
      if (!parsed.success) {
        return jsonError('Invalid request body', 400, undefined, NO_STORE);
      }
    }
  } catch {
    return jsonError('Invalid JSON body', 400, undefined, NO_STORE);
  }

  if (
    !(await checkRateLimit(`intelligence:investigation-rerun:${actor.id}`, 10, 60_000)).allowed ||
    !(await checkRateLimit(`intelligence:investigation-rerun:${actor.id}:${id.data}`, 2, 60_000)).allowed
  ) {
    return jsonError('Too many re-run requests', 429, undefined, NO_STORE);
  }

  try {
    const result = await requestAutoInvestigationRerun(actor, id.data);
    if (result === 'unavailable') {
      return jsonError('Not found', 404, undefined, NO_STORE);
    }
    if (result === 'off') {
      return jsonError(
        'Automatic investigation is turned off for this service.',
        409,
        undefined,
        NO_STORE
      );
    }
    if (result === 'review_required') {
      return jsonError(
        'Previous investigation job requires operator replay in queue settings.',
        409,
        undefined,
        NO_STORE
      );
    }
    return jsonOk({ status: 'requested' }, 202, NO_STORE);
  } catch (error) {
    logger.warn('[Intelligence] Auto-investigation re-run failed', {
      error: error instanceof Error ? error.name : 'error',
    });
    return jsonError('Service unavailable', 503, undefined, NO_STORE);
  }
}
