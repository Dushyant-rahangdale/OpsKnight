'use server';

import { z } from 'zod/v3';
import { getCurrentAuthorizationActor } from '@/lib/rbac';
import { periodReview } from '@/lib/intelligence/helpers/period-review';
import type { OnDemandDetail } from '@/lib/intelligence/helpers/on-demand';

/** "What drove this period" for the signed-in viewer and the report's filters; null when off or on failure. */
const searchSchema = z.string().max(1_000);

export async function periodReviewAction(search: string): Promise<OnDemandDetail | null> {
  try {
    return await periodReview(await getCurrentAuthorizationActor(), searchSchema.parse(search));
  } catch {
    return null;
  }
}
