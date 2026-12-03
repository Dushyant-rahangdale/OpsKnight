'use server';

import * as z from 'zod/v3';
import { getCurrentAuthorizationActor } from '@/lib/rbac';
import { explainPolicy } from '@/lib/intelligence/helpers/policy-explain';
import type { OnDemandDetail } from '@/lib/intelligence/helpers/on-demand';

const idSchema = z.string().trim().min(1).max(64);

/** "Review this policy": a helper, never a gate; any failure answers null. */
export async function explainPolicyAction(id: unknown): Promise<OnDemandDetail | null> {
  const parsed = idSchema.safeParse(id);
  if (!parsed.success) return null;
  try {
    return await explainPolicy(await getCurrentAuthorizationActor(), parsed.data);
  } catch {
    return null;
  }
}
