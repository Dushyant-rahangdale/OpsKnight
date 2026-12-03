'use server';

import * as z from 'zod/v3';
import { getCurrentAuthorizationActor } from '@/lib/rbac';
import { explainSchedule } from '@/lib/intelligence/helpers/schedule-explain';
import type { OnDemandDetail } from '@/lib/intelligence/helpers/on-demand';

const idSchema = z.string().trim().min(1).max(64);

/** "Explain this rotation": a helper, never a gate; any failure answers null. */
export async function explainScheduleAction(id: unknown): Promise<OnDemandDetail | null> {
  const parsed = idSchema.safeParse(id);
  if (!parsed.success) return null;
  try {
    return await explainSchedule(await getCurrentAuthorizationActor(), parsed.data);
  } catch {
    return null;
  }
}
