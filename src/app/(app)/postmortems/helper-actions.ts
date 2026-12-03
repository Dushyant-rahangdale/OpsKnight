'use server';

import { getCurrentAuthorizationActor } from '@/lib/rbac';
import { postmortemThemes } from '@/lib/intelligence/helpers/postmortem-themes';
import type { OnDemandDetail } from '@/lib/intelligence/helpers/on-demand';

/** "Find recurring themes": a helper, never a gate; any failure answers null. */
export async function postmortemThemesAction(): Promise<OnDemandDetail | null> {
  try {
    return await postmortemThemes(await getCurrentAuthorizationActor());
  } catch {
    return null;
  }
}
