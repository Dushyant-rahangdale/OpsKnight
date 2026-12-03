'use server';

import { z } from 'zod/v3';
import { getCurrentAuthorizationActor } from '@/lib/rbac';
import { STAKEHOLDER_UPDATE_PHASES } from '@/lib/business-services/stakeholder-comms';
import { opsHelpersOn } from '@/lib/intelligence/helpers/on-demand';
import { stakeholderDraft } from '@/lib/intelligence/helpers/stakeholder-draft';

const DraftSchema = z.object({
  incidentId: z.string().trim().min(1).max(100),
  phase: z.enum(STAKEHOLDER_UPDATE_PHASES),
  template: z.string().max(2000),
});

/** Whether the "Draft with AI" control shows: the small-helpers switch. */
export async function stakeholderDraftAvailableAction(): Promise<boolean> {
  return opsHelpersOn().catch(() => false);
}

/** A draft for the stakeholder message box; null leaves the template as it is. Never sends anything. */
export async function stakeholderDraftAction(
  incidentId: string,
  phase: string,
  template: string
): Promise<string | null> {
  try {
    const input = DraftSchema.parse({ incidentId, phase, template });
    return await stakeholderDraft(await getCurrentAuthorizationActor(), input.incidentId, input);
  } catch {
    return null;
  }
}
