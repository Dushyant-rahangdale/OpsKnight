'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod/v4';
import { AppError } from '@/lib/errors';
import { logger } from '@/lib/logger';
import { CAPABILITIES } from '@/lib/authorization';
import { serviceReadWhere } from '@/lib/authorization-filters';
import type { AuthorizationActor } from '@/lib/authorization-policy';
import { assertCapability, getCurrentAuthorizationActor } from '@/lib/rbac';
import prisma from '@/lib/prisma';
import { reviewDependency } from '@/lib/intelligence/dependencies/service';

export type DependencyReviewState = { message: string; ok: boolean } | null;

/** Most suggestions one "Approve all" / "Reject all" click may review. */
const MAX_BATCH_REVIEW = 25;

const id = z.string().trim().min(1).max(64);
const decision = z.enum(['APPROVE', 'REJECT']);

const inputSchema = z.object({ serviceId: id, dependencyId: id, decision }).strict();

const batchSchema = z
  .object({ serviceId: id, dependencyIds: z.array(id).min(1).max(MAX_BATCH_REVIEW), decision })
  .strict();

/**
 * Reviews one suggestion if it still exists, touches the service being viewed and connects two services
 * the caller may read; the state change and audit are the existing `reviewDependency`.
 */
async function reviewOne(
  actor: AuthorizationActor,
  userId: string,
  serviceId: string,
  dependencyId: string,
  choice: 'APPROVE' | 'REJECT'
): Promise<boolean> {
  const readable = serviceReadWhere(actor);
  const edge = await prisma.serviceDependency.findFirst({
    where: {
      id: dependencyId,
      status: 'SUGGESTED',
      OR: [{ upstreamServiceId: serviceId }, { downstreamServiceId: serviceId }],
      upstream: readable,
      downstream: readable,
    },
    select: { id: true },
  });
  if (!edge) return false;
  return (await reviewDependency(edge.id, choice, { actorId: userId, source: 'UI' })) === 'updated';
}

function failed(error: unknown): DependencyReviewState {
  if (error instanceof AppError)
    return { message: error.fields?.[0]?.message ?? error.userMessage, ok: false };
  logger.error('[Intelligence] Service dependency review failed', {
    error: error instanceof Error ? error.message : String(error),
  });
  return { message: 'Unable to save. Refresh and try again.', ok: false };
}

/**
 * Approves or rejects an observed-dependency suggestion from the service page. Requires
 * INTELLIGENCE_MANAGE, and the suggestion must touch the service being viewed and connect two services
 * the caller may read; the review itself (state change and audit) is the existing `reviewDependency`.
 */
export async function reviewServiceDependencyAction(
  _state: DependencyReviewState,
  form: FormData
): Promise<DependencyReviewState> {
  try {
    const user = await assertCapability(CAPABILITIES.INTELLIGENCE_MANAGE);
    const parsed = inputSchema.safeParse({
      serviceId: form.get('serviceId'),
      dependencyId: form.get('dependencyId'),
      decision: form.get('decision'),
    });
    if (!parsed.success) return { message: 'Choose approve or reject.', ok: false };
    const { serviceId, dependencyId, decision: choice } = parsed.data;
    const actor = await getCurrentAuthorizationActor();
    const updated = await reviewOne(actor, user.id, serviceId, dependencyId, choice);
    revalidatePath(`/services/${serviceId}`);
    if (!updated) return { message: 'That suggestion no longer exists.', ok: false };
    return {
      message: choice === 'APPROVE' ? 'Dependency approved.' : 'Suggestion rejected.',
      ok: true,
    };
  } catch (error) {
    return failed(error);
  }
}

/**
 * "Approve all" / "Reject all" for the suggestions shown on the service page: the same permission and
 * per-edge checks as a single review, one edge at a time, at most MAX_BATCH_REVIEW per click.
 */
export async function reviewServiceDependenciesAction(
  _state: DependencyReviewState,
  form: FormData
): Promise<DependencyReviewState> {
  try {
    const user = await assertCapability(CAPABILITIES.INTELLIGENCE_MANAGE);
    const parsed = batchSchema.safeParse({
      serviceId: form.get('serviceId'),
      dependencyIds: [...new Set(form.getAll('dependencyId'))],
      decision: form.get('decision'),
    });
    if (!parsed.success) return { message: 'Choose approve or reject.', ok: false };
    const { serviceId, dependencyIds, decision: choice } = parsed.data;
    const actor = await getCurrentAuthorizationActor();
    let done = 0;
    let refused = 0;
    let firstRefusal = '';
    try {
      // Sequential on purpose: each approval checks for cycles against the edges approved before it. An edge
      // the rules refuse (a cycle) is counted and skipped, so the rest are still reviewed.
      for (const dependencyId of dependencyIds) {
        try {
          if (await reviewOne(actor, user.id, serviceId, dependencyId, choice)) done += 1;
        } catch (error) {
          if (!(error instanceof AppError)) throw error;
          refused += 1;
          firstRefusal ||= error.fields?.[0]?.message ?? error.userMessage;
        }
      }
    } finally {
      revalidatePath(`/services/${serviceId}`);
    }
    const gone = dependencyIds.length - done - refused;
    const verb = choice === 'APPROVE' ? 'approved' : 'rejected';
    return {
      message: [
        `${done} suggestion${done === 1 ? '' : 's'} ${verb}.`,
        refused ? `${refused} skipped. ${firstRefusal}` : '',
        gone ? `${gone} no longer existed.` : '',
      ]
        .filter(Boolean)
        .join(' '),
      ok: done > 0,
    };
  } catch (error) {
    return failed(error);
  }
}
