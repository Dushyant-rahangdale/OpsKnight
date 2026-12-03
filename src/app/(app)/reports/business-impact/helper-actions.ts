'use server';

import { getCurrentAuthorizationActor } from '@/lib/rbac';
import { periodReview } from '@/lib/intelligence/helpers/period-review';
import type { OnDemandDetail } from '@/lib/intelligence/helpers/on-demand';

/** "What drove this period" for the signed-in viewer and the report's filters; null when off or on failure. */
export async function periodReviewAction(search: string): Promise<OnDemandDetail | null> {
  try {
    return await periodReview(await getCurrentAuthorizationActor(), String(search));
  } catch {
    return null;
  }
}
