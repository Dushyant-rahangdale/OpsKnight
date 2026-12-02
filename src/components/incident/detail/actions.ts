'use server';

import { z } from 'zod/v3';
import prisma from '@/lib/prisma';
import { revalidatePath } from 'next/cache';
import {
  assertCanViewIncident,
  getCurrentAuthorizationActor,
  getCurrentUser,
  getUserPermissions,
} from '@/lib/rbac';
import { AppError, toPublicAppError } from '@/lib/errors';
import { AUTHORIZATION_ACTIONS, authorize } from '@/lib/authorization-policy';
import { INCIDENT_ROLE_KEYS } from '@/lib/incidents/roles';
import { assertCanChangeIncidentRole } from '@/lib/incidents/role-access';
import { assignIncidentRoleCommand } from '@/lib/incidents/roles-command';
import { assertCanChangeMajorIncident, setMajorIncident } from '@/lib/incidents/major';
import { runSerializableTransaction } from '@/lib/db-utils';
import { visibleIncidentSource } from '@/lib/automation/presentation/source-visibility';
import { keepSince, timelineCompleteSince } from '@/lib/incidents/timeline-window';
import {
  addNote,
  addWatcher,
  removeWatcher,
  updateIncidentDescription,
  updateIncidentStatus,
} from '@/app/(app)/incidents/actions';
import { reopenIncidentAsOperator } from '@/lib/incidents/operator-lifecycle';
import { MAX_REOPEN_REASON_LENGTH } from '@/lib/incidents/reopen-reason';
import {
  authorizeIncidentEscalation,
  escalationTargetAccess,
  requestIncidentEscalation,
} from '@/lib/escalation/authorization';
import {
  describeManualEscalation,
  manualEscalationTargetSchema,
} from '@/lib/escalation/manual-target';
import { previewIncidentEscalation, type EscalationPreview } from '@/lib/escalation/preview';
import { resolveIncidentResponderRouting } from '@/lib/escalation/routing';

const incidentIdSchema = z.string().trim().min(1).max(191);
const noteSchema = z.string().trim().min(1).max(50_000);
const watcherIdSchema = z.string().trim().min(1).max(191);
const watcherRoleSchema = z.string().trim().min(1).max(64);
const descriptionSchema = z.string().max(50_000);

function incidentId(value: string) {
  return incidentIdSchema.parse(value);
}

/** A failed dialog action, with the user-facing message (production redacts thrown server-action errors). */
export type IncidentActionFailure = { ok: false; error: string };

async function asResult<T extends object>(
  run: () => Promise<T>
): Promise<({ ok: true } & T) | IncidentActionFailure> {
  try {
    return { ok: true, ...(await run()) };
  } catch (error) {
    return { ok: false, error: toPublicAppError(error).message };
  }
}

const DEFAULT_OLDER_PAGE = 100;

function pageSize(limit: unknown) {
  const value = typeof limit === 'number' && Number.isFinite(limit) ? Math.trunc(limit) : NaN;
  return Number.isNaN(value) ? DEFAULT_OLDER_PAGE : Math.min(Math.max(1, value), 200);
}

function cursorDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new AppError({ code: 'VALIDATION_FAILED', userMessage: 'Invalid pagination cursor.' });
  }
  return date;
}

export async function addIncidentDetailNote(incidentIdValue: string, formData: FormData) {
  const parsedIncidentId = incidentId(incidentIdValue);
  const content = noteSchema.parse(formData.get('content'));
  await addNote(parsedIncidentId, content);
}

export async function acknowledgeIncidentDetail(incidentIdValue: string) {
  await updateIncidentStatus(incidentId(incidentIdValue), 'ACKNOWLEDGED');
}

// Unacknowledge/unsnooze/unsuppress only. RESOLVED is excluded so a stale click can never reopen.
const reopenFromSchema = z.enum(['ACKNOWLEDGED', 'SNOOZED', 'SUPPRESSED']);

export async function reopenIncidentDetail(incidentIdValue: string, fromStatus: string) {
  await updateIncidentStatus(
    incidentId(incidentIdValue),
    'OPEN',
    reopenFromSchema.parse(fromStatus)
  );
}

const reopenResolvedSchema = z
  .object({
    reason: z.string().trim().max(MAX_REOPEN_REASON_LENGTH).optional(),
    assigneeId: z.string().trim().min(1).max(191).optional(),
    teamId: z.string().trim().min(1).max(191).optional(),
  })
  .strict()
  .refine(value => !(value.assigneeId && value.teamId), {
    message: 'Reopen to either a person or a team, not both.',
  });

/** Reopen a RESOLVED incident (the Reopen dialog). `changed: false` means someone already reopened it. */
export async function reopenResolvedIncidentDetail(
  incidentIdValue: string,
  input: z.input<typeof reopenResolvedSchema>
): Promise<{ ok: true; changed: boolean } | IncidentActionFailure> {
  return asResult(async () => {
    const { changed } = await reopenIncidentAsOperator(
      incidentId(incidentIdValue),
      reopenResolvedSchema.parse(input)
    );
    return { changed };
  });
}

export async function suppressIncidentDetail(incidentIdValue: string) {
  await updateIncidentStatus(incidentId(incidentIdValue), 'SUPPRESSED');
}

export async function addIncidentDetailWatcher(incidentIdValue: string, formData: FormData) {
  const parsedIncidentId = incidentId(incidentIdValue);
  const watcherId = watcherIdSchema.parse(formData.get('watcherId'));
  const role = watcherRoleSchema.parse(formData.get('watcherRole'));
  await addWatcher(parsedIncidentId, watcherId, role);
}

export async function removeIncidentDetailWatcher(incidentIdValue: string, formData: FormData) {
  const parsedIncidentId = incidentId(incidentIdValue);
  const watcherId = watcherIdSchema.parse(formData.get('watcherMemberId'));
  await removeWatcher(parsedIncidentId, watcherId);
}

export async function updateIncidentDetailDescription(
  incidentIdValue: string,
  description: string
) {
  await updateIncidentDescription(
    incidentId(incidentIdValue),
    descriptionSchema.parse(description)
  );
}

import { redactNotificationError } from '@/lib/notification-operations';
export async function loadOlderIncidentNotes(
  incidentIdValue: string,
  beforeDateISO: string,
  beforeId?: string,
  limit = 100
) {
  const parsedIncidentId = incidentId(incidentIdValue);
  await assertCanViewIncident(parsedIncidentId);
  const before = cursorDate(beforeDateISO);
  const notes = await prisma.incidentNote.findMany({
    where: {
      incidentId: parsedIncidentId,
      ...(beforeId
        ? {
            OR: [{ createdAt: { lt: before } }, { createdAt: before, id: { lt: beforeId } }],
          }
        : { createdAt: { lt: before } }),
    },
    include: {
      user: {
        select: {
          id: true,
          name: true,
          email: true,
          avatarUrl: true,
          gender: true,
        },
      },
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: pageSize(limit),
  });
  return notes.map(n => ({
    id: n.id,
    content: n.content,
    createdAt: n.createdAt,
    user: n.user,
  }));
}

export type TableCursor = {
  createdAt: string;
  id: string;
};

export type TimelineActivityCursors = {
  eventCursor?: TableCursor;
  noteCursor?: TableCursor;
  notificationCursor?: TableCursor;
};

function buildTableCursorFilter(cursor?: TableCursor) {
  if (!cursor) return {};
  const before = cursorDate(cursor.createdAt);
  return {
    OR: [{ createdAt: { lt: before } }, { createdAt: before, id: { lt: cursor.id } }],
  };
}

export async function loadOlderIncidentTimelineActivity(
  incidentIdValue: string,
  cursorsOrBeforeDateISO: TimelineActivityCursors | string,
  beforeIdOrLimit?: string | number,
  limitParam = 100
) {
  const parsedIncidentId = incidentId(incidentIdValue);
  await assertCanViewIncident(parsedIncidentId);

  let eventFilter = {};
  let noteFilter = {};
  let notifFilter = {};
  let limit = limitParam;

  if (typeof cursorsOrBeforeDateISO === 'object' && cursorsOrBeforeDateISO !== null) {
    eventFilter = buildTableCursorFilter(cursorsOrBeforeDateISO.eventCursor);
    noteFilter = buildTableCursorFilter(cursorsOrBeforeDateISO.noteCursor);
    notifFilter = buildTableCursorFilter(cursorsOrBeforeDateISO.notificationCursor);
    if (typeof beforeIdOrLimit === 'number') {
      limit = beforeIdOrLimit;
    }
  } else {
    const before = cursorDate(cursorsOrBeforeDateISO);
    const cursorFilter =
      typeof beforeIdOrLimit === 'string' && beforeIdOrLimit
        ? {
            OR: [{ createdAt: { lt: before } }, { createdAt: before, id: { lt: beforeIdOrLimit } }],
          }
        : { createdAt: { lt: before } };
    eventFilter = cursorFilter;
    noteFilter = cursorFilter;
    notifFilter = cursorFilter;
  }

  const take = pageSize(limit);
  const [fetchedEvents, fetchedNotes, fetchedNotifications] = await Promise.all([
    prisma.incidentEvent.findMany({
      where: {
        incidentId: parsedIncidentId,
        ...eventFilter,
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take,
    }),
    prisma.incidentNote.findMany({
      where: {
        incidentId: parsedIncidentId,
        ...noteFilter,
      },
      include: {
        user: {
          select: {
            id: true,
            name: true,
            email: true,
            avatarUrl: true,
            gender: true,
          },
        },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take,
    }),
    prisma.notification.findMany({
      where: {
        incidentId: parsedIncidentId,
        ...notifFilter,
      },
      select: {
        id: true,
        channel: true,
        status: true,
        recipientDisplay: true,
        errorMsg: true,
        createdAt: true,
        sentAt: true,
        deliveredAt: true,
        failedAt: true,
        user: { select: { id: true, name: true, email: true } },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take,
    }),
  ]);

  // One cutoff across the three tables: rows older than it are fetched by the next page, so a page never skips rows.
  const since = timelineCompleteSince([
    { rows: fetchedEvents, take },
    { rows: fetchedNotes, take },
    { rows: fetchedNotifications, take },
  ]);
  const events = keepSince(fetchedEvents, since);
  const notes = keepSince(fetchedNotes, since);
  const notifications = keepSince(fetchedNotifications, since);

  const permissions = await getUserPermissions();
  const decision = await prisma.incidentAutomationDecision.findUnique({
    where: { incidentId: parsedIncidentId },
    select: { incidentId: true },
  });
  const automationTraces = await prisma.automationTrace.findMany({
    where: { incidentId: parsedIncidentId },
    select: { incidentId: true },
    take: 1,
  });
  const source = await prisma.incident.findUnique({
    where: { id: parsedIncidentId },
    select: { automationSourceRestricted: true },
  });
  const visible = visibleIncidentSource(
    {
      events,
      automationDecision: decision,
      automationTraces,
      automationSourceRestricted: source?.automationSourceRestricted,
    },
    permissions.capabilities.includes('incident.sensitive.read')
  );
  return {
    events: visible.events.map(e => ({
      id: e.id,
      message: e.message,
      type: e.type,
      channel: e.channel,
      createdAt: e.createdAt,
    })),
    notes: notes.map(n => ({
      id: n.id,
      content: n.content,
      createdAt: n.createdAt,
      user: n.user,
    })),
    notifications: notifications.map(notif => ({
      id: notif.id,
      channel: notif.channel,
      status: notif.status,
      recipientDisplay: notif.recipientDisplay,
      errorMsg: redactNotificationError(notif.errorMsg),
      createdAt: notif.createdAt,
      sentAt: notif.sentAt,
      deliveredAt: notif.deliveredAt,
      failedAt: notif.failedAt,
      user: notif.user,
    })),
  };
}

const roleChangeSchema = z
  .object({
    roleKey: z.enum(INCIDENT_ROLE_KEYS),
    userId: z.string().trim().min(1).max(191).nullable(),
  })
  .strict();

/** Sets (or, with `userId: null`, clears) one incident role from the incident page. */
export async function setIncidentDetailRole(
  incidentIdValue: string,
  roleKey: string,
  userId: string | null
) {
  const parsedIncidentId = incidentId(incidentIdValue);
  const input = roleChangeSchema.parse({ roleKey, userId });
  const permissions = await getUserPermissions();
  if (!permissions.authenticated) throw new AppError({ code: 'AUTHENTICATION_REQUIRED' });
  const actor = await getCurrentAuthorizationActor();
  // Relationship-aware check: operators take roles, the commander delegates, managers set any.
  await assertCanChangeIncidentRole(actor, parsedIncidentId, input.roleKey, input.userId);
  const user = await getCurrentUser();
  const result = await assignIncidentRoleCommand({
    incidentId: parsedIncidentId,
    roleKey: input.roleKey,
    userId: input.userId,
    actor: { id: user.id, name: user.name },
    source: 'UI',
  });
  revalidatePath(`/incidents/${parsedIncidentId}`);
  revalidatePath(`/m/incidents/${parsedIncidentId}`);
  return { changed: result.changed };
}

const majorSchema = z.object({ major: z.boolean(), takeCommand: z.boolean().optional() }).strict();

/** Declares (optionally taking the commander role) or stands down a major incident from the incident page. */
export async function setIncidentDetailMajor(
  incidentIdValue: string,
  input: z.input<typeof majorSchema>
): Promise<{ ok: true; changed: boolean } | IncidentActionFailure> {
  return asResult(() => setMajor(incidentIdValue, input));
}

async function setMajor(incidentIdValue: string, input: z.input<typeof majorSchema>) {
  const parsedIncidentId = incidentId(incidentIdValue);
  const parsed = majorSchema.parse(input);
  const permissions = await getUserPermissions();
  if (!permissions.authenticated) throw new AppError({ code: 'AUTHENTICATION_REQUIRED' });
  const [actor, user] = await Promise.all([getCurrentAuthorizationActor(), getCurrentUser()]);
  const commanderUserId = parsed.major && parsed.takeCommand ? user.id : undefined;
  await assertCanChangeMajorIncident(actor, parsedIncidentId, commanderUserId);
  const result = await runSerializableTransaction(tx =>
    setMajorIncident(tx, {
      incidentId: parsedIncidentId,
      major: parsed.major,
      actor: { id: user.id, name: user.name },
      source: 'UI',
      commanderUserId,
    })
  );
  revalidatePath(`/incidents/${parsedIncidentId}`);
  revalidatePath(`/m/incidents/${parsedIncidentId}`);
  return { changed: result.changed };
}

const businessServiceIdSchema = z.string().trim().min(1).max(100);

/** Marks (MANUAL) or unmarks (kept as an exclusion) a business service as impacted. */
export async function setIncidentDetailBusinessImpact(
  incidentIdValue: string,
  businessServiceIdValue: string,
  impacted: boolean
) {
  const parsedIncidentId = incidentId(incidentIdValue);
  const actor = await getCurrentAuthorizationActor();
  const { setIncidentImpactCommand } = await import('@/lib/business-services/impacts');
  await setIncidentImpactCommand(
    {
      incidentId: parsedIncidentId,
      businessServiceId: businessServiceIdSchema.parse(businessServiceIdValue),
      impacted: z.boolean().parse(impacted),
    },
    actor
  );
  revalidatePath(`/incidents/${parsedIncidentId}`);
  revalidatePath(`/m/incidents/${parsedIncidentId}`);
}

/** Business services the responder can see, for the "+ Impacted business service" picker. */
export async function searchIncidentDetailBusinessServices(query: string) {
  const actor = await getCurrentAuthorizationActor();
  // The picker only feeds setIncidentImpactCommand, which needs INCIDENT_MANAGE; do not list names to anyone who cannot use them.
  if (!authorize({ actor, action: AUTHORIZATION_ACTIONS.INCIDENT_MANAGE }).allowed) return [];
  const { businessServiceReadWhere } = await import('@/lib/business-services/commands');
  const needle = z.string().max(120).parse(query).trim();
  const rows = await prisma.businessService.findMany({
    where: {
      AND: [
        businessServiceReadWhere(actor),
        needle ? { name: { contains: needle, mode: 'insensitive' } } : {},
      ],
    },
    orderBy: { name: 'asc' },
    take: 20,
    select: { id: true, name: true, criticality: true },
  });
  // Health beside each option, so the responder picks the one that is actually hurting.
  const { getHealthSnapshot } = await import('@/lib/business-services/health');
  const health = await getHealthSnapshot()
    .then(snapshot => snapshot.health)
    .catch(() => null);
  return rows.map(row => ({ ...row, status: health?.get(row.id)?.status ?? null }));
}

const escalationRequestKeySchema = z.string().trim().min(8).max(100);
const OPTION_LIMIT = 200;

/** Who the Escalate dialog's choice would page, without paging anyone. */
export async function previewIncidentEscalationDetail(
  incidentIdValue: string,
  target: z.input<typeof manualEscalationTargetSchema>
): Promise<{ ok: true; preview: EscalationPreview } | IncidentActionFailure> {
  return asResult(async () => {
    const user = await getCurrentUser();
    const preview = await previewIncidentEscalation({
      incidentId: incidentId(incidentIdValue),
      actorId: user.id,
      target: manualEscalationTargetSchema.parse(target),
    });
    return { preview };
  });
}

/**
 * The Escalate dialog (web and mobile). `requestKey` is minted once per dialog confirmation, so a
 * double submit or a retried request replays the first result instead of paging twice.
 */
export async function escalateIncidentDetail(
  incidentIdValue: string,
  target: z.input<typeof manualEscalationTargetSchema>,
  requestKey: string
): Promise<
  { ok: true; requested: boolean; escalated: boolean; message: string } | IncidentActionFailure
> {
  return asResult(async () => {
    const user = await getCurrentUser();
    const result = await requestIncidentEscalation({
      incidentId: incidentId(incidentIdValue),
      actor: { userId: user.id, name: user.name },
      source: 'WEB',
      target: manualEscalationTargetSchema.parse(target),
      idempotency: { key: escalationRequestKeySchema.parse(requestKey), principalId: user.id },
    });
    revalidatePath(`/incidents/${incidentIdValue}`);
    return {
      requested: result.requested,
      escalated: result.requested && result.execution.escalated,
      message: describeManualEscalation(result),
    };
  });
}

/**
 * Pickers for the Escalate dialog: bounded, names only. Users come from the assignee picker. Only
 * someone who may escalate this incident gets an answer; team and schedule names (and the person
 * picker) need incident manage, policy names also need escalation-policy read.
 */
export async function listEscalationTargetOptions(incidentIdValue: string): Promise<{
  teams: Array<{ id: string; name: string }>;
  schedules: Array<{ id: string; name: string }>;
  policies: Array<{ id: string; name: string }>;
  /** The policy this incident escalates on now, so the picker can mark it instead of offering a no-op switch. */
  currentPolicyId: string | null;
  canPage: boolean;
  canSwitchPolicy: boolean;
}> {
  const user = await getCurrentUser();
  const scope = { actorId: user.id, incidentId: incidentId(incidentIdValue) };
  await authorizeIncidentEscalation(scope);
  const access = await escalationTargetAccess(scope);
  const byName = { orderBy: { name: 'asc' as const }, take: OPTION_LIMIT };
  const [teams, schedules, policies, currentPolicyId] = await Promise.all([
    access.manage ? prisma.team.findMany({ select: { id: true, name: true }, ...byName }) : [],
    access.manage
      ? prisma.onCallSchedule.findMany({ select: { id: true, name: true }, ...byName })
      : [],
    access.policies
      ? prisma.escalationPolicy.findMany({
          where: { archivedAt: null },
          select: { id: true, name: true },
          ...byName,
        })
      : [],
    access.policies ? currentEscalationPolicyId(scope.incidentId) : null,
  ]);
  return {
    teams,
    schedules,
    policies,
    currentPolicyId,
    canPage: access.manage,
    canSwitchPolicy: access.policies,
  };
}

async function currentEscalationPolicyId(id: string): Promise<string | null> {
  const incident = await prisma.incident.findUnique({ where: { id }, select: { serviceId: true } });
  if (!incident) return null;
  // A broken pin only loses the "(current)" mark; the switch itself still repairs it.
  const routing = await resolveIncidentResponderRouting(id, incident.serviceId).catch(() => null);
  return routing?.type === 'NO_ESCALATION' ? null : (routing?.policy?.id ?? null);
}
