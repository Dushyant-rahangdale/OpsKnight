'use server';

import * as z from 'zod/v3';
import { getCurrentAuthorizationActor } from '@/lib/rbac';
import { explainAlertNoise } from '@/lib/intelligence/helpers/alert-noise-explain';
import type { OnDemandDetail } from '@/lib/intelligence/helpers/on-demand';

const idSchema = z.string().trim().min(1).max(64).nullable();

/** "Why is this source noisy?": a helper, never a gate; any failure answers null. */
export async function explainAlertNoiseAction(serviceId: unknown): Promise<OnDemandDetail | null> {
  const parsed = idSchema.safeParse(serviceId ?? null);
  if (!parsed.success) return null;
  try {
    return await explainAlertNoise(await getCurrentAuthorizationActor(), parsed.data);
  } catch {
    return null;
  }
}
