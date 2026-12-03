'use server';

import { z } from 'zod';
import { getCurrentAuthorizationActor } from '@/lib/rbac';
import { serviceHealthBrief } from '@/lib/intelligence/helpers/service-health';
import { serviceSetupSuggestionsBrief } from '@/lib/intelligence/helpers/service-setup-suggestions';
import { serviceTuningSuggestions } from '@/lib/intelligence/helpers/service-tuning';
import type { OnDemandDetail } from '@/lib/intelligence/helpers/on-demand';

const serviceId = z.string().min(1).max(64);

/** The Overview's health brief for the signed-in viewer; null when off, unreadable or on any failure. */
export async function serviceHealthBriefAction(id: string): Promise<OnDemandDetail | null> {
  const parsed = serviceId.safeParse(id);
  if (!parsed.success) return null;
  try {
    return await serviceHealthBrief(await getCurrentAuthorizationActor(), parsed.data);
  } catch {
    return null;
  }
}

/** Setup suggestions copied from similar services in the same team; null when off, unreadable or on failure. */
export async function serviceSetupSuggestionsAction(id: string): Promise<OnDemandDetail | null> {
  const parsed = serviceId.safeParse(id);
  if (!parsed.success) return null;
  try {
    return await serviceSetupSuggestionsBrief(await getCurrentAuthorizationActor(), parsed.data);
  } catch {
    return null;
  }
}

/** SLA, support-hours and ack-timeout suggestions from the last 90 days; null when off or on failure. */
export async function serviceTuningAction(id: string): Promise<OnDemandDetail | null> {
  const parsed = serviceId.safeParse(id);
  if (!parsed.success) return null;
  try {
    return await serviceTuningSuggestions(await getCurrentAuthorizationActor(), parsed.data);
  } catch {
    return null;
  }
}
