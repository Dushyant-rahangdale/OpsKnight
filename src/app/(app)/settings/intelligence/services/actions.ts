'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import prisma from '@/lib/prisma';
import { AppError } from '@/lib/errors';
import { logger } from '@/lib/logger';
import { assertCapability } from '@/lib/rbac';
import { CAPABILITIES } from '@/lib/authorization';
import {
  INTELLIGENCE_MODES,
  type IntelligenceModeValue,
  type PolicyDefinition,
} from '@/lib/intelligence/contract';
import {
  getNoiseControlPolicy,
  refreshSoon,
  saveNoiseControlPolicy,
} from '@/lib/intelligence/noise-controls/manage';
import { NOISE_CONTROL_MODES } from '@/lib/intelligence/noise-controls/contract';
import {
  clearServiceOverride,
  publishPolicyVersion,
  resolveEffectivePolicy,
} from '@/lib/intelligence/settings/service';

export type ServicePolicyActionState = { message: string; ok: boolean };

const PATH = '/settings/intelligence/services';

function failure(error: unknown): ServicePolicyActionState {
  if (error instanceof AppError) {
    const detail = error.fields?.[0];
    const message =
      error.code === 'PRECONDITION_FAILED'
        ? 'This policy changed since you opened the page. Refresh and try again.'
        : detail
          ? `${error.userMessage} (${detail.field}: ${detail.message})`
          : error.userMessage;
    return { message, ok: false };
  }
  logger.error('[Intelligence] Service policy action failed', {
    error: error instanceof Error ? error.message : String(error),
  });
  return { message: 'Unable to save. Refresh and try again.', ok: false };
}

const text = (form: FormData, name: string) => {
  const value = form.get(name);
  return typeof value === 'string' ? value : '';
};

/** Publishes the service's own policy, starting from whatever currently applies to it. */
export async function saveServicePolicyAction(
  _state: ServicePolicyActionState,
  form: FormData
): Promise<ServicePolicyActionState> {
  try {
    const actor = await assertCapability(CAPABILITIES.INTELLIGENCE_MANAGE);
    const serviceId = text(form, 'serviceId');
    const mode = text(form, 'mode') as IntelligenceModeValue;
    if (!serviceId) return { message: 'Choose a service.', ok: false };
    if (!INTELLIGENCE_MODES.includes(mode)) return { message: 'Choose a valid mode.', ok: false };
    const current = await resolveEffectivePolicy(serviceId);
    const definition: PolicyDefinition = {
      ...current.definition,
      similarity: {
        ...current.definition.similarity,
        enabled: form.get('similarityEnabled') === 'on',
      },
      response: { ...current.definition.response, enabled: form.get('responseEnabled') === 'on' },
      triage: { enabled: form.get('triageEnabled') === 'on' },
    };
    const result = await publishPolicyVersion(
      { serviceId },
      {
        mode,
        definition,
        reason: text(form, 'reason') || 'Service policy override',
        expectedHeadVersion: Number(text(form, 'expectedHeadVersion')),
      },
      { actorId: actor.id, source: 'UI' }
    );
    revalidatePath(PATH);
    return { message: `Service policy version ${result.version} published.`, ok: true };
  } catch (error) {
    return failure(error);
  }
}

export async function clearServiceOverrideAction(
  _state: ServicePolicyActionState,
  form: FormData
): Promise<ServicePolicyActionState> {
  try {
    const actor = await assertCapability(CAPABILITIES.INTELLIGENCE_MANAGE);
    const result = await clearServiceOverride(text(form, 'serviceId'), {
      actorId: actor.id,
      source: 'UI',
    });
    revalidatePath(PATH);
    return result === 'cleared'
      ? { message: 'This service now follows the global policy.', ok: true }
      : { message: 'This service has no override.', ok: false };
  } catch (error) {
    return failure(error);
  }
}

const serviceIntelligenceSchema = z.object({
  serviceId: z.string().min(1).max(64),
  mode: z.enum(INTELLIGENCE_MODES),
  noiseMode: z.enum(NOISE_CONTROL_MODES),
  expectedHeadVersion: z.coerce.number().int().min(0),
  expectedNoiseRevision: z.coerce.number().int().min(0),
  reason: z.string().max(500).optional(),
  acknowledgeReadiness: z.boolean(),
});

/**
 * Saves a service's suggestions policy and noise-controls policy together. Both publishes join one
 * transaction, so a stale revision, a failed readiness gate or a rejected mode on either half rolls back
 * both. A half whose value is unchanged is not republished.
 */
export async function saveServiceIntelligenceAction(
  _state: ServicePolicyActionState,
  form: FormData
): Promise<ServicePolicyActionState> {
  try {
    const actor = await assertCapability(CAPABILITIES.INTELLIGENCE_MANAGE);
    const parsed = serviceIntelligenceSchema.safeParse({
      serviceId: text(form, 'serviceId'),
      mode: text(form, 'mode'),
      noiseMode: text(form, 'noiseMode'),
      expectedHeadVersion: text(form, 'expectedHeadVersion'),
      expectedNoiseRevision: text(form, 'expectedNoiseRevision'),
      reason: text(form, 'reason') || undefined,
      acknowledgeReadiness: form.get('acknowledgeReadiness') === 'on',
    });
    if (!parsed.success) return { message: 'Check the choices and try again.', ok: false };
    const input = parsed.data;
    const actorRef = { actorId: actor.id, source: 'UI' as const };
    const similarity = form.get('similarityEnabled') === 'on';
    const response = form.get('responseEnabled') === 'on';
    const triage = form.get('triageEnabled') === 'on';

    const applied = await prisma.$transaction(
      async tx => {
        const done: string[] = [];
        const current = await resolveEffectivePolicy(input.serviceId, tx);
        const d = current.definition;
        const policyChanged =
          current.mode !== input.mode ||
          d.similarity.enabled !== similarity ||
          d.response.enabled !== response ||
          (d.triage?.enabled ?? false) !== triage;
        if (policyChanged) {
          await publishPolicyVersion(
            { serviceId: input.serviceId },
            {
              mode: input.mode,
              definition: {
                ...d,
                similarity: { ...d.similarity, enabled: similarity },
                response: { ...d.response, enabled: response },
                triage: { enabled: triage },
              },
              reason: input.reason || 'Service policy override',
              expectedHeadVersion: input.expectedHeadVersion,
            },
            actorRef,
            tx
          );
          done.push('suggestions');
        }
        const own = await getNoiseControlPolicy(input.serviceId, tx);
        const effective = own.revision > 0 ? own : await getNoiseControlPolicy(null, tx);
        if (effective.mode !== input.noiseMode) {
          await saveNoiseControlPolicy(
            {
              serviceId: input.serviceId,
              mode: input.noiseMode,
              definition: effective.definition,
              expectedRevision: input.expectedNoiseRevision,
              acknowledgeReadiness: input.acknowledgeReadiness,
            },
            actorRef,
            tx
          );
          done.push('noise controls');
        }
        return done;
      },
      { timeout: 20_000 }
    );
    if (applied.includes('noise controls')) refreshSoon();
    revalidatePath(PATH);
    return applied.length
      ? { message: `Saved ${applied.join(' and ')}.`, ok: true }
      : { message: 'Nothing changed.', ok: false };
  } catch (error) {
    // Neither half is applied when this fails: the transaction rolled both back.
    const state = failure(error);
    return { ...state, message: `Nothing was saved. ${state.message}` };
  }
}
