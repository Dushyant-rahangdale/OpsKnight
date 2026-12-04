'use server';

import { revalidatePath } from 'next/cache';
import { AppError } from '@/lib/errors';
import { logger } from '@/lib/logger';
import prisma from '@/lib/prisma';
import { assertCapability } from '@/lib/rbac';
import { CAPABILITIES } from '@/lib/authorization';
import { parse as parseYaml } from 'yaml';
import {
  deletePolicy,
  getPolicy,
  retireLegacyInvestigationSwitches,
  rollbackPolicy,
  savePolicy,
} from '@/lib/intelligence/auto-investigation/policy';
import {
  AUTO_INVESTIGATION_LIMITS,
  quickSetupDefinition,
  quickSetupSchema,
} from '@/lib/intelligence/auto-investigation/contract';
import {
  simulatePolicy,
  type SimulationResult,
} from '@/lib/intelligence/auto-investigation/simulate';
import {
  deleteBinding,
  discoverBindings,
  saveBinding,
  testServiceBindings,
} from '@/lib/intelligence/auto-investigation/bindings';
import type { EvidencePack } from '@/lib/intelligence/auto-investigation/evidence';

export type AutoInvestigationActionState = {
  ok: boolean;
  message: string;
  simulation?: SimulationResult;
  evidence?: EvidencePack | null;
};

const AI_PATH = '/settings/intelligence/ai';
const servicePath = (serviceId: string) =>
  `/settings/intelligence/services/${encodeURIComponent(serviceId)}/squire`;

const text = (form: FormData, name: string) => {
  const value = form.get(name);
  return typeof value === 'string' ? value.trim() : '';
};

function failure(error: unknown, fallback: string): AutoInvestigationActionState {
  if (error instanceof AppError) {
    if (error.code === 'PRECONDITION_FAILED')
      return {
        ok: false,
        message: 'This changed since you opened the page. Refresh and try again.',
      };
    const detail = error.fields?.[0];
    return {
      ok: false,
      message: detail
        ? `${error.userMessage} (${detail.field}: ${detail.message})`
        : error.userMessage,
    };
  }
  logger.error('[Squire] Auto-investigation settings action failed', {
    error: error instanceof Error ? error.message : String(error),
  });
  return { ok: false, message: fallback };
}

/** The editor sends the rules as JSON text (it doubles as export/import for GitOps). */
function definitionFrom(form: FormData): unknown {
  const raw = text(form, 'definition');
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    try {
      // JSON or YAML (the GitOps export format); the schema bounds whatever it parses to.
      return parseYaml(raw.slice(0, 200_000), { maxAliasCount: 50 });
    } catch {
      throw new AppError({
        code: 'VALIDATION_FAILED',
        fields: [
          {
            field: 'definition',
            code: 'invalid_format',
            message: 'The rules are not valid JSON or YAML',
          },
        ],
      });
    }
  }
}

const policyInput = (form: FormData) => ({
  scopeKey: text(form, 'scopeKey'),
  mode: text(form, 'mode'),
  inheritParent: form.get('inheritParent') === 'on',
  definition: definitionFrom(form),
});

export async function saveAutoInvestigationPolicyAction(
  _state: AutoInvestigationActionState,
  form: FormData
): Promise<AutoInvestigationActionState> {
  try {
    const actor = await assertCapability(CAPABILITIES.INTELLIGENCE_MANAGE);
    const saved = await savePolicy(
      {
        ...policyInput(form),
        expectedRevision: Number(text(form, 'expectedRevision') || 0),
        skipShadowCheck: form.get('skipShadowCheck') === 'on',
      },
      { actorId: actor.id, source: 'UI' }
    );
    revalidatePath(AI_PATH);
    const serviceId = saved.scopeKey.startsWith('SERVICE:') ? saved.scopeKey.slice(8) : null;
    if (serviceId) revalidatePath(servicePath(serviceId));
    return { ok: true, message: `Saved (revision ${saved.revision}).` };
  } catch (error) {
    return failure(error, 'Unable to save the policy. Refresh and try again.');
  }
}

/** The settings page's simple setup: one switch, depth, which incidents and services, chat posting and a monthly cap. */
export async function saveQuickAutoInvestigationAction(
  _state: AutoInvestigationActionState,
  form: FormData
): Promise<AutoInvestigationActionState> {
  try {
    const actor = await assertCapability(CAPABILITIES.INTELLIGENCE_MANAGE);
    const cap = text(form, 'monthlyUsd');
    const selected = form.get('serviceScope') === 'SELECTED';
    const services = [...new Set(form.getAll('services').map(String).filter(Boolean))];
    if (selected && services.length === 0)
      return { ok: false, message: 'Pick at least one service, or choose All services.' };
    if (services.length > AUTO_INVESTIGATION_LIMITS.maxListValues)
      return {
        ok: false,
        message: `Pick at most ${AUTO_INVESTIGATION_LIMITS.maxListValues} services, or choose All services.`,
      };
    if (
      services.length &&
      (await prisma.service.count({ where: { id: { in: services } } })) !== services.length
    )
      return { ok: false, message: 'A picked service no longer exists. Refresh and try again.' };
    const setup = quickSetupSchema.safeParse({
      enabled: form.get('enabled') === 'on',
      depth: text(form, 'depth'),
      incidents: text(form, 'incidents'),
      investigateTopPriority: form.get('investigateTopPriority') === 'on',
      postToChat: form.get('postToChat') === 'on',
      ...(cap ? { monthlyUsd: Number(cap) } : {}),
      ...(selected ? { services } : {}),
    });
    if (!setup.success) return { ok: false, message: 'Check the choices and try again.' };
    const current = await getPolicy('WORKSPACE');
    const saved = await savePolicy(
      {
        scopeKey: 'WORKSPACE',
        mode: setup.data.enabled ? 'ON' : 'OFF',
        inheritParent: true,
        definition: quickSetupDefinition(setup.data, current?.definition ?? null),
        expectedRevision: Number(text(form, 'expectedRevision') || 0),
      },
      { actorId: actor.id, source: 'UI' }
    );
    // Every incident is covered now: the old per-service switch has nothing left to do.
    const retired =
      setup.data.enabled && setup.data.incidents === 'ALL' && !setup.data.services
        ? await retireLegacyInvestigationSwitches({ actorId: actor.id, source: 'UI' })
        : 0;
    revalidatePath(AI_PATH);
    return {
      ok: true,
      message: retired
        ? `On for every incident (revision ${saved.revision}); the old per-service switch was turned off on ${retired} service${retired === 1 ? '' : 's'}.`
        : setup.data.enabled
          ? `On: new incidents are checked automatically (revision ${saved.revision}).`
          : `Off (revision ${saved.revision}).`,
    };
  } catch (error) {
    return failure(error, 'Unable to save. Refresh and try again.');
  }
}

export async function deleteAutoInvestigationPolicyAction(
  _state: AutoInvestigationActionState,
  form: FormData
): Promise<AutoInvestigationActionState> {
  try {
    const actor = await assertCapability(CAPABILITIES.INTELLIGENCE_MANAGE);
    const scopeKey = text(form, 'scopeKey');
    await deletePolicy(scopeKey, Number(text(form, 'expectedRevision') || 0), {
      actorId: actor.id,
      source: 'UI',
    });
    revalidatePath(AI_PATH);
    if (scopeKey.startsWith('SERVICE:')) revalidatePath(servicePath(scopeKey.slice(8)));
    return { ok: true, message: 'Policy removed; the parent scope applies now.' };
  } catch (error) {
    return failure(error, 'Unable to remove the policy. Refresh and try again.');
  }
}

export async function simulateAutoInvestigationPolicyAction(
  _state: AutoInvestigationActionState,
  form: FormData
): Promise<AutoInvestigationActionState> {
  try {
    await assertCapability(CAPABILITIES.INTELLIGENCE_MANAGE);
    const simulation = await simulatePolicy({
      ...policyInput(form),
      days: Number(text(form, 'days') || 7),
    });
    return { ok: true, message: 'Simulated.', simulation };
  } catch (error) {
    return failure(error, 'Unable to simulate the policy.');
  }
}

export async function saveTelemetryBindingAction(
  _state: AutoInvestigationActionState,
  form: FormData
): Promise<AutoInvestigationActionState> {
  try {
    const actor = await assertCapability(CAPABILITIES.INTELLIGENCE_MANAGE);
    const optional = (name: string) => text(form, name) || undefined;
    const recipes = text(form, 'recipes');
    let parsedRecipes: unknown = null;
    if (recipes) {
      try {
        parsedRecipes = JSON.parse(recipes);
      } catch {
        return { ok: false, message: 'The recipe overrides are not valid JSON.' };
      }
    }
    const saved = await saveBinding(
      {
        ...(optional('id') ? { id: optional('id') } : {}),
        serviceId: text(form, 'serviceId'),
        connectionId: text(form, 'connectionId'),
        environment: text(form, 'environment'),
        selector: {
          ...(optional('service') ? { service: optional('service') } : {}),
          ...(optional('env') ? { env: optional('env') } : {}),
          ...(optional('matchers') ? { matchers: optional('matchers') } : {}),
          ...(optional('logGroup') ? { logGroup: optional('logGroup') } : {}),
          ...(optional('pipelineId') ? { pipelineId: Number(optional('pipelineId')) } : {}),
          ...(optional('entity') ? { entity: optional('entity') } : {}),
        },
        recipes: parsedRecipes,
        enabled: form.get('enabled') === 'on',
        expectedRevision: Number(text(form, 'expectedRevision') || 0),
      },
      { actorId: actor.id, source: 'UI' }
    );
    revalidatePath(servicePath(saved.serviceId));
    revalidatePath(AI_PATH);
    return { ok: true, message: 'Binding saved.' };
  } catch (error) {
    return failure(error, 'Unable to save the binding. Refresh and try again.');
  }
}

export async function deleteTelemetryBindingAction(
  _state: AutoInvestigationActionState,
  form: FormData
): Promise<AutoInvestigationActionState> {
  try {
    const actor = await assertCapability(CAPABILITIES.INTELLIGENCE_MANAGE);
    await deleteBinding(text(form, 'id'), Number(text(form, 'expectedRevision') || 0), {
      actorId: actor.id,
      source: 'UI',
    });
    const serviceId = text(form, 'serviceId');
    if (serviceId) revalidatePath(servicePath(serviceId));
    revalidatePath(AI_PATH);
    return { ok: true, message: 'Binding removed.' };
  } catch (error) {
    return failure(error, 'Unable to remove the binding. Refresh and try again.');
  }
}

export async function testTelemetryBindingsAction(
  _state: AutoInvestigationActionState,
  form: FormData
): Promise<AutoInvestigationActionState> {
  try {
    await assertCapability(CAPABILITIES.INTELLIGENCE_MANAGE);
    const evidence = await testServiceBindings(
      text(form, 'serviceId'),
      text(form, 'environment'),
      text(form, 'bindingId') || undefined
    );
    return evidence
      ? { ok: true, message: 'Read the last 30 minutes.', evidence }
      : { ok: false, message: 'Service not found.' };
  } catch (error) {
    return failure(error, 'Unable to test the bindings.');
  }
}

export async function discoverTelemetryBindingsAction(
  _state: AutoInvestigationActionState,
  _form: FormData
): Promise<AutoInvestigationActionState> {
  try {
    await assertCapability(CAPABILITIES.INTELLIGENCE_MANAGE);
    const added = await discoverBindings();
    revalidatePath(AI_PATH);
    return {
      ok: true,
      message: added
        ? `${added} suggestion${added === 1 ? '' : 's'} added. Review them on each service’s Squire page.`
        : 'No new suggestions.',
    };
  } catch (error) {
    return failure(error, 'Unable to look for bindings.');
  }
}

export async function rollbackAutoInvestigationPolicyAction(
  _state: AutoInvestigationActionState,
  form: FormData
): Promise<AutoInvestigationActionState> {
  try {
    const actor = await assertCapability(CAPABILITIES.INTELLIGENCE_MANAGE);
    const scopeKey = text(form, 'scopeKey');
    const saved = await rollbackPolicy(
      scopeKey,
      Number(text(form, 'revision')),
      Number(text(form, 'expectedRevision') || 0),
      { actorId: actor.id, source: 'UI' }
    );
    revalidatePath(AI_PATH);
    if (scopeKey.startsWith('SERVICE:')) revalidatePath(servicePath(scopeKey.slice(8)));
    return { ok: true, message: `Restored as revision ${saved.revision}.` };
  } catch (error) {
    return failure(error, 'Unable to restore that revision. Refresh and try again.');
  }
}
