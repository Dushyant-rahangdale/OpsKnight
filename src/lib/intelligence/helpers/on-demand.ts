import 'server-only';
import type { AuthorizationActor } from '@/lib/authorization-policy';
import { registerAiGateway } from '../ai/gateway';
import { outputTokensFor, type AiFeature } from '../ai/output-limits';
import { resolveLanguageModel, type AiCapability, type AiDataClass } from '../ai/port';
import { redactPersonalData, redactSecrets } from '../ai/redact';
import { cachedGenerate } from '../ai/result-cache';
import { getAiSettings } from '../ai/settings';
import { getIntelligenceSettings } from '../settings/service';

/** What an on-demand helper answers: the deterministic text always, the model's phrasing when there is one. */
export interface OnDemandDetail {
  detail: string;
  phrasing: string | null;
  /** Deterministic follow-ups (e.g. the settings section to fix), shown under the answer. */
  links?: { label: string; href: string }[];
}

/** The small-helpers switch (off by default) that every on-demand helper sits behind. */
export async function opsHelpersOn(): Promise<boolean> {
  const settings = await getIntelligenceSettings();
  return settings.enabled && settings.opsHelpersEnabled;
}

/**
 * One interactive, cached model call that rewrites `facts` under `instruction`. Null when AI is off, no
 * provider is cleared for the facts' data class, or anything fails: callers then show their deterministic text.
 */
export async function phraseOnDemand(
  actor: AuthorizationActor,
  input: {
    feature: AiFeature;
    capability: AiCapability;
    prompt: { id: string; version: number };
    instruction: string;
    facts: string;
    scope?: string;
    /** Scheduled work passes 'background'; a person opening a feature is 'interactive'. */
    callSite?: 'interactive' | 'background';
    /** 'PERSONAL' when the facts carry free text that may name people (only providers cleared for it). */
    dataClass?: Extract<AiDataClass, 'INTERNAL' | 'PERSONAL'>;
  }
): Promise<string | null> {
  const dataClass = input.dataClass ?? 'INTERNAL';
  try {
    if (!(await getAiSettings()).enabled) return null;
    registerAiGateway();
    const port = await resolveLanguageModel(input.capability, dataClass);
    if (!port) return null;
    const result = await cachedGenerate(
      port,
      {
        context: {
          actorId: actor.id,
          capability: input.capability,
          callSite: input.callSite ?? 'interactive',
          dataClass,
        },
        messages: [
          { role: 'system', content: input.instruction, dataClass },
          // Facts can quote incident titles or typed notes: strip secrets, emails, phones and IPs before they leave.
          { role: 'user', content: redactPersonalData(redactSecrets(input.facts)), dataClass },
        ],
        maxOutputTokens: outputTokensFor(input.feature),
      },
      { prompt: input.prompt, ...(input.scope ? { scope: input.scope } : {}) }
    );
    // The panels render plain text, so markdown emphasis and headings would show as literal symbols.
    const plain = result.text
      .replace(/\*\*([^*]+)\*\*|__([^_]+)__/g, '$1$2')
      .replace(/^#{1,6}\s+/gm, '')
      .trim();
    return redactSecrets(plain).slice(0, 1_200) || null;
  } catch {
    return null;
  }
}

/** Whether an on-demand helper would get a model at all: AI on and a provider cleared for the data class. */
export async function onDemandModelAvailable(
  capability: AiCapability,
  dataClass: Extract<AiDataClass, 'INTERNAL' | 'PERSONAL'> = 'INTERNAL'
): Promise<boolean> {
  try {
    if (!(await getAiSettings()).enabled) return false;
    registerAiGateway();
    return (await resolveLanguageModel(capability, dataClass)) !== null;
  } catch {
    return false;
  }
}
