'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import prisma from '@/lib/prisma';
import { getCurrentUser } from '@/lib/rbac';
import { parseDateTimeInTimeZone } from '@/lib/timezone';
import {
  scheduleActionError,
  scheduleValidationError,
  type ScheduleActionState,
} from '@/lib/schedule-action-errors';
import {
  COVER_REQUEST_NOTE_MAX,
  acceptScheduleCover,
  cancelScheduleCover,
  declineScheduleCover,
  requestScheduleCover,
} from '@/lib/schedules/cover-requests';

const id = z.string().trim().min(1).max(64);

const requestSchema = z.object({
  scheduleId: id,
  targetUserId: z
    .string()
    .trim()
    .max(64)
    .transform(value => value || null),
  start: z.string().trim().min(1).max(32),
  end: z.string().trim().min(1).max(32),
  note: z.string().max(COVER_REQUEST_NOTE_MAX).optional(),
});

/** Ask a teammate (or anyone on the schedule) to cover a period; times are in the schedule's zone. */
export async function requestCover(formData: FormData): Promise<ScheduleActionState> {
  const parsed = requestSchema.safeParse({
    scheduleId: formData.get('scheduleId') ?? '',
    targetUserId: formData.get('targetUserId') ?? '',
    start: formData.get('start') ?? '',
    end: formData.get('end') ?? '',
    note: formData.get('note') ?? undefined,
  });
  if (!parsed.success) return scheduleValidationError('Check the cover request fields.');

  try {
    const user = await getCurrentUser();
    const schedule = await prisma.onCallSchedule.findUnique({
      where: { id: parsed.data.scheduleId },
      select: { timeZone: true },
    });
    if (!schedule) return scheduleValidationError('Schedule not found.');
    const start = parseDateTimeInTimeZone(parsed.data.start, schedule.timeZone);
    const end = parseDateTimeInTimeZone(parsed.data.end, schedule.timeZone);
    if (!start || !end) return scheduleValidationError('Invalid date format.');

    await requestScheduleCover(
      {
        scheduleId: parsed.data.scheduleId,
        targetUserId: parsed.data.targetUserId,
        start,
        end,
        note: parsed.data.note,
      },
      user
    );
    revalidatePath(`/schedules/${parsed.data.scheduleId}`);
    return { success: true };
  } catch (error) {
    return scheduleActionError(error, 'Failed to request cover.');
  }
}

type CoverResponse = 'accept' | 'decline' | 'cancel';

const COMMANDS = {
  accept: acceptScheduleCover,
  decline: declineScheduleCover,
  cancel: cancelScheduleCover,
} as const;

/** Accept, decline or cancel a pending cover request; the domain command enforces who may. */
export async function respondToCoverRequest(
  scheduleId: string,
  requestId: string,
  response: CoverResponse
): Promise<ScheduleActionState> {
  const parsed = z
    .object({ scheduleId: id, requestId: id, response: z.enum(['accept', 'decline', 'cancel']) })
    .safeParse({ scheduleId, requestId, response });
  if (!parsed.success) return scheduleValidationError('Invalid cover request.');

  try {
    const user = await getCurrentUser();
    await COMMANDS[parsed.data.response](parsed.data.requestId, user);
    revalidatePath(`/schedules/${parsed.data.scheduleId}`);
    return { success: true };
  } catch (error) {
    return scheduleActionError(error, 'Failed to update the cover request.');
  }
}
