import { NextRequest } from 'next/server';
import prisma from '@/lib/prisma';
import { jsonError, jsonOk } from '@/lib/api-response';
import { AppError, isAppError } from '@/lib/errors';
import { assertCanManageWarRoom } from '@/lib/rbac';
import { scheduleJob } from '@/lib/jobs/queue';

export async function POST(
  _request: NextRequest,
  context: { params: Promise<{ id: string; roomId: string }> }
) {
  try {
    const { id, roomId } = await context.params;
    await assertCanManageWarRoom(id);
    const room = await prisma.incidentWarRoom.findFirst({
      where: { id: roomId, incidentId: id },
      select: { id: true, state: true, provider: true },
    });
    if (!room)
      return jsonError(
        new AppError({ code: 'RESOURCE_NOT_FOUND', userMessage: 'War room not found.' })
      );
    if (room.state !== 'READY')
      return jsonError(
        new AppError({
          code: 'VALIDATION_FAILED',
          userMessage: 'Participants can only be synchronized after the war room is ready.',
        })
      );
    // A sync still waiting to run covers this click too; don't queue one job per click.
    // shortcut: check-then-insert can race two clicks into two jobs; harmless (sync is idempotent).
    const pending = await prisma.backgroundJob.findFirst({
      where: {
        type: 'WAR_ROOM_PARTICIPANT_SYNC',
        status: 'PENDING',
        payload: { path: ['warRoomId'], equals: room.id },
      },
      select: { id: true },
    });
    if (pending) {
      return jsonOk({ queued: true, jobId: pending.id, state: 'PENDING', provider: room.provider });
    }
    const jobId = await scheduleJob(
      'WAR_ROOM_PARTICIPANT_SYNC',
      new Date(),
      { warRoomId: room.id },
      5
    );
    return jsonOk({ queued: true, jobId, state: 'PENDING', provider: room.provider });
  } catch (error) {
    return jsonError(
      isAppError(error)
        ? error
        : new AppError({
            code: 'INTERNAL_ERROR',
            userMessage: 'Unable to synchronize war-room participants.',
          })
    );
  }
}
