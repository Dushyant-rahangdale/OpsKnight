'use server';

import * as z from 'zod/v3';
import { getCurrentAuthorizationActor } from '@/lib/rbac';
import { explainIntegrations } from '@/lib/intelligence/helpers/integration-explain';
import type { OnDemandDetail } from '@/lib/intelligence/helpers/on-demand';

const idSchema = z.string().trim().min(1).max(64);

/** "Why no alerts?": a helper, never a gate; any failure answers null. */
export async function explainIntegrationsAction(
  serviceId: unknown
): Promise<OnDemandDetail | null> {
  const parsed = idSchema.safeParse(serviceId);
  if (!parsed.success) return null;
  try {
    return await explainIntegrations(await getCurrentAuthorizationActor(), parsed.data);
  } catch {
    return null;
  }
}
