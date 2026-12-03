'use server';

import { z } from 'zod';
import { getCurrentAuthorizationActor } from '@/lib/rbac';
import { businessServiceStatusNarrative } from '@/lib/intelligence/helpers/business-service-narrative';
import { businessServiceMemberSuggestions } from '@/lib/intelligence/helpers/business-service-modelling';
import type { OnDemandDetail } from '@/lib/intelligence/helpers/on-demand';
import { assertCanManageBusinessServices } from '@/lib/business-services/commands';

const businessServiceId = z.string().min(1).max(64);

/** "Explain in plain words" on Why this status, for the signed-in viewer; null when off or on any failure. */
export async function businessServiceNarrativeAction(id: string): Promise<OnDemandDetail | null> {
  const parsed = businessServiceId.safeParse(id);
  if (!parsed.success) return null;
  try {
    return await businessServiceStatusNarrative(await getCurrentAuthorizationActor(), parsed.data);
  } catch {
    return null;
  }
}

/** "Suggest members" on the members tab, for people who can change business services; null otherwise. */
export async function businessServiceModellingAction(id: string): Promise<OnDemandDetail | null> {
  const parsed = businessServiceId.safeParse(id);
  if (!parsed.success) return null;
  try {
    const actor = await getCurrentAuthorizationActor();
    assertCanManageBusinessServices(actor);
    return await businessServiceMemberSuggestions(actor, parsed.data);
  } catch {
    return null;
  }
}
