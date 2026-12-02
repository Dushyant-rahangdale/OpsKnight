'use server';

import { revalidatePath } from 'next/cache';
import { assertResponderOrAbove, getCurrentUser } from '@/lib/rbac';
import { getUserTimeZone, formatDateTime } from '@/lib/timezone';
import { logger } from '@/lib/logger';
import { executeIncidentLifecycleCommand } from '@/lib/incidents/lifecycle';
import type { IncidentStatus } from '@prisma/client';

export async function snoozeIncidentWithDuration(
  incidentId: string,
  durationMinutes: number,
  reason?: string,
  /** The status the caller showed: a conflict instead of snoozing an incident that moved meanwhile. */
  expectedStatus?: IncidentStatus
) {
  try {
    await assertResponderOrAbove();
  } catch (error) {
    throw new Error(error instanceof Error ? error.message : 'Unauthorized');
  }

  if (!Number.isInteger(durationMinutes) || durationMinutes <= 0) {
    throw new Error('Snooze duration must be a positive number of minutes.');
  }

  const snoozedUntil = new Date(Date.now() + durationMinutes * 60 * 1000);
  const user = await getCurrentUser();
  const userTimeZone = getUserTimeZone(user ?? undefined);
  const normalizedReason = reason?.trim() || null;

  try {
    // The lifecycle transaction persists both the transition side effects and
    // the finite AUTO_UNSNOOZE timer. There is no post-commit scheduling gap.
    await executeIncidentLifecycleCommand({
      incidentId,
      command: 'SNOOZE',
      source: 'WEB',
      actor: { id: user.id, name: user.name ?? undefined },
      snoozedUntil,
      snoozeReason: normalizedReason,
      ...(expectedStatus ? { expectedStatus } : {}),
      eventMessage: `Incident snoozed until ${formatDateTime(snoozedUntil, userTimeZone, { format: 'datetime', includeTimeZone: true })}${normalizedReason ? ` (Reason: ${normalizedReason})` : ''}${user ? ` by ${user.name}` : ''}`,
    });

    revalidatePath(`/incidents/${incidentId}`);
    revalidatePath(`/m/incidents/${incidentId}`);
    revalidatePath('/incidents');
    revalidatePath('/');
  } catch (error) {
    logger.error('Failed to snooze incident', {
      component: 'snooze-actions',
      error,
      incidentId,
      userId: user?.id,
    });
    throw error;
  }
}
