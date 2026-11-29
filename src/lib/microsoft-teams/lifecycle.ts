import prisma from '@/lib/prisma';
import { Prisma } from '@prisma/client';
import { emitAuditEvent } from '@/lib/audit';
import { clearMicrosoftTeamsTokenCaches } from './client';

type TeamsRevocationScope = {
  destinationIds?: string[];
  reason: string;
};

/**
 * Settle Teams delivery work without ever converting an unknown external
 * side-effect into a known failure. Callers own the surrounding transaction so
 * routing disablement and delivery fencing commit atomically.
 */
/**
 * Revocation can settle a large backlog (e.g. during an outage), so callers run
 * it in a transaction with this longer timeout instead of Prisma's 5s default.
 */
export const TEAMS_REVOCATION_TX_OPTIONS = { timeout: 30_000, maxWait: 10_000 } as const;

export async function revokeMicrosoftTeamsOperations(
  tx: Prisma.TransactionClient,
  scope: TeamsRevocationScope
): Promise<{ operationIds: string[]; jobsCancelled: number }> {
  if (scope.destinationIds && scope.destinationIds.length === 0)
    return { operationIds: [], jobsCancelled: 0 };
  // Filter by destination in the database rather than loading every Teams operation.
  const operations = await tx.externalOperation.findMany({
    where: {
      provider: 'MICROSOFT_TEAMS',
      status: { in: ['PENDING', 'PROCESSING', 'AMBIGUOUS'] },
      ...(scope.destinationIds
        ? {
            OR: scope.destinationIds.map(destinationId => ({
              requestPayload: { path: ['destinationId'], equals: destinationId },
            })),
          }
        : {}),
    },
    select: { id: true, status: true, resultPayload: true },
  });

  const ambiguousIds: string[] = [];
  const safeIds: string[] = [];
  for (const operation of operations) {
    const result = operation.resultPayload as Record<string, unknown> | null;
    const remainsAmbiguous =
      operation.status === 'AMBIGUOUS' ||
      (operation.status === 'PROCESSING' && result?.createAttempted === true);
    (remainsAmbiguous ? ambiguousIds : safeIds).push(operation.id);
  }

  // Set-based updates: a constant number of statements regardless of backlog size.
  if (ambiguousIds.length > 0) {
    await tx.microsoftTeamsIncidentMessage.updateMany({
      where: { createOperationId: { in: ambiguousIds } },
      data: { createState: 'AMBIGUOUS', mutationLeaseToken: null, mutationLeaseExpiresAt: null },
    });
    await tx.externalOperation.updateMany({
      where: { id: { in: ambiguousIds } },
      data: {
        status: 'AMBIGUOUS',
        nextAttemptAt: new Date('9999-12-31T23:59:59.999Z'),
        lastError: `${scope.reason}; the create may have completed and requires manual reconciliation.`,
        leaseToken: null,
        leaseExpiresAt: null,
      },
    });
  }
  if (safeIds.length > 0) {
    await tx.microsoftTeamsIncidentMessage.deleteMany({
      where: { messageId: { in: safeIds.map(id => `__reserved__:${id}`) } },
    });
    await tx.microsoftTeamsIncidentMessage.updateMany({
      where: { createOperationId: { in: safeIds } },
      data: {
        createState: 'NONE',
        createOperationId: null,
        mutationLeaseToken: null,
        mutationLeaseExpiresAt: null,
      },
    });
    await tx.externalOperation.updateMany({
      where: { id: { in: safeIds } },
      data: {
        status: 'FAILED',
        nextAttemptAt: new Date(),
        lastError: `${scope.reason}; queued delivery revoked.`,
        leaseToken: null,
        leaseExpiresAt: null,
      },
    });
  }

  const operationIds = operations.map(operation => operation.id);
  if (operationIds.length === 0) return { operationIds, jobsCancelled: 0 };
  const operationSet = new Set(operationIds);
  const jobs = await tx.backgroundJob.findMany({
    where: { type: 'EXTERNAL_OPERATION', status: { in: ['PENDING', 'PROCESSING'] } },
    select: { id: true, payload: true },
  });
  const jobIds = jobs
    .filter(job => {
      const operationId = (job.payload as Record<string, unknown> | null)?.operationId;
      return typeof operationId === 'string' && operationSet.has(operationId);
    })
    .map(job => job.id);
  if (jobIds.length > 0) {
    await tx.backgroundJob.updateMany({
      where: { id: { in: jobIds } },
      data: { status: 'CANCELLED', completedAt: new Date(), error: scope.reason },
    });
  }
  return { operationIds, jobsCancelled: jobIds.length };
}

/**
 * Revoke every unsettled Teams war-room provisioning lease in the same
 * transaction that removes its authority.  A create that has crossed the
 * network boundary is deliberately retained as AMBIGUOUS: treating it as a
 * failure would permit a later worker to duplicate a channel.
 *
 * Also fences collaboration jobs (WAR_ROOM_PROJECT / WAR_ROOM_PARTICIPANT_SYNC)
 * for READY/CLOSING rooms whose authority was revoked: their in-flight Graph
 * attempts are cancelled and their health is degraded so the queue retry path
 * cannot leak a stale projection or member sync.
 */
export async function revokeMicrosoftTeamsWarRoomProvisioning(
  tx: Prisma.TransactionClient,
  scope: TeamsRevocationScope
): Promise<{ warRoomIds: string[]; jobsCancelled: number }> {
  const destinationFilter = scope.destinationIds
    ? { destinationId: { in: scope.destinationIds } }
    : {};
  const candidates = await tx.incidentWarRoom.findMany({
    where: {
      provider: 'MICROSOFT_TEAMS',
      state: { in: ['PROVISIONING', 'AMBIGUOUS'] },
      ...destinationFilter,
    },
    select: { id: true, destinationId: true, createAttemptedAt: true },
  });
  const attemptedIds = candidates.filter(room => room.createAttemptedAt).map(room => room.id);
  const safeIds = candidates.filter(room => !room.createAttemptedAt).map(room => room.id);
  const now = new Date();

  if (attemptedIds.length > 0) {
    await tx.incidentWarRoom.updateMany({
      where: { id: { in: attemptedIds }, state: { in: ['PROVISIONING', 'AMBIGUOUS'] } },
      data: {
        state: 'AMBIGUOUS',
        provisioningToken: null,
        lastErrorCode: 'WAR_ROOM_AUTHORITY_REVOKED',
        lastError: `${scope.reason}; channel creation may have completed and requires marker reconciliation.`,
      },
    });
  }
  if (safeIds.length > 0) {
    await tx.incidentWarRoom.updateMany({
      where: { id: { in: safeIds }, state: { in: ['PROVISIONING', 'AMBIGUOUS'] } },
      data: {
        state: 'FAILED',
        provisioningToken: null,
        lastErrorCode: 'WAR_ROOM_AUTHORITY_REVOKED',
        lastError: scope.reason,
      },
    });
  }

  // Collaboration surface: READY/CLOSING rooms that were routing through the
  // revoked destination must not keep projecting cards or syncing members.
  const collaborationCandidates = await tx.incidentWarRoom.findMany({
    where: {
      provider: 'MICROSOFT_TEAMS',
      state: { in: ['READY', 'CLOSING'] },
      ...destinationFilter,
    },
    select: { id: true, destinationId: true },
  });
  if (collaborationCandidates.length > 0) {
    await tx.incidentWarRoom.updateMany({
      where: { id: { in: collaborationCandidates.map(room => room.id) } },
      data: {
        health: 'DEGRADED',
        lastErrorCode: 'WAR_ROOM_AUTHORITY_REVOKED',
        lastError: scope.reason,
        projectionLeaseToken: null,
        projectionLeaseExpiresAt: null,
      },
    });
  }

  const roomIds = [
    ...candidates.map(room => room.id),
    ...collaborationCandidates.map(room => room.id),
  ];
  if (roomIds.length === 0) return { warRoomIds: [], jobsCancelled: 0 };
  const jobs = await tx.backgroundJob.findMany({
    where: {
      type: { in: ['WAR_ROOM_PROVISION', 'WAR_ROOM_PROJECT', 'WAR_ROOM_PARTICIPANT_SYNC'] },
      status: { in: ['PENDING', 'PROCESSING'] },
    },
    select: { id: true, payload: true },
  });
  const roomSet = new Set(roomIds);
  const jobIds = jobs
    .filter(job => {
      const warRoomId = (job.payload as Record<string, unknown> | null)?.warRoomId;
      return typeof warRoomId === 'string' && roomSet.has(warRoomId);
    })
    .map(job => job.id);
  if (jobIds.length > 0) {
    await tx.backgroundJob.updateMany({
      where: { id: { in: jobIds }, status: { in: ['PENDING', 'PROCESSING'] } },
      data: { status: 'CANCELLED', completedAt: now, error: scope.reason },
    });
  }
  // Deduplicate warRoomIds across provision + collaboration surfaces.
  return { warRoomIds: [...new Set(roomIds)], jobsCancelled: jobIds.length };
}

export async function disconnectMicrosoftTeamsIntegration(
  /** Null when the system removes it, for example once the undo window ends. */
  actorId: string | null,
  options?: { deleteConfig?: boolean }
): Promise<void> {
  const deleteConfig = options?.deleteConfig ?? true;
  await prisma.$transaction(async tx => {
    const destinations = await tx.microsoftTeamsDestination.findMany({
      select: { id: true, serviceId: true },
    });
    const routedServices = await tx.service.findMany({
      where: { serviceNotificationChannels: { has: 'MICROSOFT_TEAMS' } },
      select: { id: true, serviceNotificationChannels: true },
    });

    for (const service of routedServices) {
      await tx.service.update({
        where: { id: service.id },
        data: {
          serviceNotificationChannels: service.serviceNotificationChannels.filter(
            channel => channel !== 'MICROSOFT_TEAMS'
          ),
        },
      });
    }

    const revoked = await revokeMicrosoftTeamsOperations(tx, {
      reason: 'Microsoft Teams integration disconnected',
    });
    const revokedWarRooms = await revokeMicrosoftTeamsWarRoomProvisioning(tx, {
      reason: 'Microsoft Teams integration disconnected',
    });

    // What a destructive disconnect removed, for the audit row written in this same transaction.
    const removed = { cardLedger: 0, destinations: 0, installations: 0, config: 0 };
    if (deleteConfig) {
      removed.cardLedger = (await tx.microsoftTeamsIncidentMessage.deleteMany({})).count;
      removed.destinations = (await tx.microsoftTeamsDestination.deleteMany({})).count;
      removed.installations = (await tx.microsoftTeamsInstallation.deleteMany({})).count;
      removed.config = (await tx.microsoftTeamsConfig.deleteMany({})).count;
    } else {
      // Remember what is being switched off so Restore can put it back within the undo window.
      const [configs, installations, destinationFlags] = await Promise.all([
        tx.microsoftTeamsConfig.findMany({ select: { enabled: true, interactiveEnabled: true } }),
        tx.microsoftTeamsInstallation.findMany({ select: { id: true, enabled: true } }),
        tx.microsoftTeamsDestination.findMany({
          select: { id: true, enabled: true, interactiveEnabled: true },
        }),
      ]);
      const restoreState: TeamsRestoreState = {
        serviceIds: routedServices.map(service => service.id),
        config: configs[0] ?? { enabled: true, interactiveEnabled: false },
        installations,
        destinations: destinationFlags,
      };
      await tx.microsoftTeamsConfig.updateMany({
        data: {
          enabled: false,
          interactiveEnabled: false,
          disconnectedAt: new Date(),
          restoreState: restoreState as unknown as Prisma.InputJsonObject,
        },
      });
      await tx.microsoftTeamsInstallation.updateMany({ data: { enabled: false } });
      await tx.microsoftTeamsDestination.updateMany({
        data: { enabled: false, interactiveEnabled: false },
      });
    }

    await emitAuditEvent(
      {
        action: 'microsoftTeams.integration.disconnected',
        source: actorId ? 'UI' : 'SYSTEM',
        target: { type: 'SYSTEM_CONFIG', id: 'microsoft-teams' },
        actor: actorId ? { type: 'USER', id: actorId } : { type: 'SYSTEM' },
        metadata: {
          destinationsAffected: destinations.length,
          servicesUpdated: routedServices.length,
          operationsRevoked: revoked.operationIds.length,
          jobsCancelled: revoked.jobsCancelled,
          warRoomsRevoked: revokedWarRooms.warRoomIds.length,
          warRoomJobsCancelled: revokedWarRooms.jobsCancelled,
          deleted: deleteConfig,
          destinationsRemoved: removed.destinations,
          installationsRemoved: removed.installations,
          cardLedgerRowsRemoved: removed.cardLedger,
          configRowsRemoved: removed.config,
        },
      },
      tx
    );
  }, TEAMS_REVOCATION_TX_OPTIONS);
  clearMicrosoftTeamsTokenCaches();
}

/** How long a disconnected Teams integration can be restored before it is removed for good. */
export const TEAMS_RESTORE_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

type TeamsRestoreState = {
  serviceIds: string[];
  config: { enabled: boolean; interactiveEnabled: boolean };
  installations: Array<{ id: string; enabled: boolean }>;
  destinations: Array<{ id: string; enabled: boolean; interactiveEnabled: boolean }>;
};

/**
 * Undoes a disconnect inside the window: the configuration, installations and channels get the
 * on/off state they had, and services routed to Teams are routed again. Operations and war-room
 * provisioning revoked by the disconnect are not replayed. Returns false when there is nothing to
 * restore.
 */
export async function restoreMicrosoftTeamsIntegration(
  actorId: string,
  now: Date = new Date()
): Promise<boolean> {
  const restored = await prisma.$transaction(async tx => {
    const config = await tx.microsoftTeamsConfig.findFirst({
      where: { disconnectedAt: { gt: new Date(now.getTime() - TEAMS_RESTORE_WINDOW_MS) } },
      select: { id: true, restoreState: true },
    });
    const state = config?.restoreState as TeamsRestoreState | null | undefined;
    if (!config || !state) return false;
    await tx.microsoftTeamsConfig.update({
      where: { id: config.id },
      data: { ...state.config, disconnectedAt: null, restoreState: Prisma.DbNull },
    });
    for (const installation of state.installations) {
      await tx.microsoftTeamsInstallation.updateMany({
        where: { id: installation.id },
        data: { enabled: installation.enabled },
      });
    }
    for (const destination of state.destinations) {
      await tx.microsoftTeamsDestination.updateMany({
        where: { id: destination.id },
        data: { enabled: destination.enabled, interactiveEnabled: destination.interactiveEnabled },
      });
    }
    const services = await tx.service.findMany({
      where: { id: { in: state.serviceIds } },
      select: { id: true, serviceNotificationChannels: true },
    });
    for (const service of services) {
      if (service.serviceNotificationChannels.includes('MICROSOFT_TEAMS')) continue;
      await tx.service.update({
        where: { id: service.id },
        data: {
          serviceNotificationChannels: [...service.serviceNotificationChannels, 'MICROSOFT_TEAMS'],
        },
      });
    }
    await emitAuditEvent(
      {
        action: 'microsoftTeams.integration.restored',
        source: 'UI',
        target: { type: 'SYSTEM_CONFIG', id: 'microsoft-teams' },
        actor: { type: 'USER', id: actorId },
        metadata: { servicesRestored: services.length },
      },
      tx
    );
    return true;
  }, TEAMS_REVOCATION_TX_OPTIONS);
  if (restored) clearMicrosoftTeamsTokenCaches();
  return restored;
}

/** Removes a disconnected Teams integration once its undo window has ended. */
export async function purgeDisconnectedMicrosoftTeams(now: Date = new Date()): Promise<boolean> {
  const expired = await prisma.microsoftTeamsConfig.findFirst({
    where: { disconnectedAt: { lte: new Date(now.getTime() - TEAMS_RESTORE_WINDOW_MS) } },
    select: { id: true },
  });
  if (!expired) return false;
  await disconnectMicrosoftTeamsIntegration(null, { deleteConfig: true });
  return true;
}
