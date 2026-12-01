import { NextRequest } from 'next/server';
import prisma from '@/lib/prisma';
import { CAPABILITIES } from '@/lib/authorization';
import { assertCapability } from '@/lib/rbac';
import { jsonError, jsonOk } from '@/lib/api-response';
import { emitAuditEvent } from '@/lib/audit';
import { COMPLIANCE_SCHEDULE_LOCK } from '@/lib/compliance/monitoring/runner';

export async function POST(_request: NextRequest) {
  try {
    const actor = await assertCapability(CAPABILITIES.COMPLIANCE_EVALUATE);

    const now = new Date();

    const { run, queued } = await prisma.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${COMPLIANCE_SCHEDULE_LOCK}, 0))`;
      // A sweep that is running or already due covers this request; repeated clicks reuse it.
      const active = await tx.complianceMonitoringRun.findFirst({
        where: {
          OR: [{ status: 'RUNNING' }, { status: 'PENDING', scheduledFor: { lte: now } }],
        },
        orderBy: { scheduledFor: 'asc' },
      });
      if (active) return { run: active, queued: false };

      const newRun = await tx.complianceMonitoringRun.create({
        data: {
          scheduledFor: now,
          status: 'PENDING',
        },
      });

      await tx.backgroundJob.create({
        data: {
          type: 'COMPLIANCE_EVALUATION_SWEEP',
          scheduledAt: now,
          payload: { monitorRunId: newRun.id },
        },
      });

      await emitAuditEvent(
        {
          action: 'COMPLIANCE_MONITORING_RUN_REQUESTED',
          source: 'UI',
          target: { type: 'COMPLIANCE_MONITORING_RUN', id: newRun.id },
          actor: { type: 'USER', id: actor.id },
          occurredAt: now,
          metadata: { monitorRunId: newRun.id },
        },
        tx
      );

      return { run: newRun, queued: true };
    });

    return jsonOk(
      {
        monitorRunId: run.id,
        status: run.status,
        scheduledFor: run.scheduledFor.toISOString(),
        message: queued
          ? 'Compliance monitoring sweep queued successfully'
          : 'A compliance monitoring sweep is already queued or running',
      },
      202
    );
  } catch (err: unknown) {
    return jsonError(err);
  }
}
