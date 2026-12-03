import type { IncidentStatus, IncidentUrgency, Prisma } from '@prisma/client';
import { activeIncidentStatuses, mutedIncidentStatuses } from './incident-status';
import { incidentSlaSelect } from './incident-sla/select';

export type IncidentListFilter =
  | 'all'
  | 'mine'
  | 'all_open'
  | 'critical_focus'
  | 'muted'
  | 'open'
  | 'acknowledged'
  | 'resolved'
  | 'snoozed'
  | 'suppressed';
export type IncidentListSort = 'newest' | 'oldest' | 'updated' | 'status' | 'priority';

const incidentFilters: IncidentListFilter[] = [
  'all',
  'mine',
  'all_open',
  'critical_focus',
  'muted',
  'open',
  'acknowledged',
  'resolved',
  'snoozed',
  'suppressed',
];

const incidentSorts: IncidentListSort[] = ['newest', 'oldest', 'updated', 'status', 'priority'];

export function normalizeIncidentFilter(value?: string): IncidentListFilter {
  if (value && incidentFilters.includes(value as IncidentListFilter)) {
    return value as IncidentListFilter;
  }
  return 'all';
}

export function normalizeIncidentSort(value?: string): IncidentListSort {
  if (value && incidentSorts.includes(value as IncidentListSort)) {
    return value as IncidentListSort;
  }
  return 'newest';
}

export function normalizeIncidentStatus(value?: string): IncidentStatus | undefined {
  if (
    value === 'OPEN' ||
    value === 'ACKNOWLEDGED' ||
    value === 'RESOLVED' ||
    value === 'SNOOZED' ||
    value === 'SUPPRESSED'
  ) {
    return value;
  }
  return undefined;
}

export function buildIncidentWhere({
  filter,
  search,
  priority,
  urgency,
  assigneeId,
  assignee,
  serviceId,
  status,
  createdAfter,
  createdBefore,
  major,
}: {
  filter: IncidentListFilter;
  search?: string;
  priority?: string;
  urgency?: string;
  assigneeId?: string | null;
  assignee?: string;
  serviceId?: string;
  status?: IncidentStatus;
  createdAfter?: Date;
  createdBefore?: Date;
  /** Only declared major incidents. */
  major?: boolean;
}): Prisma.IncidentWhereInput {
  const where: Prisma.IncidentWhereInput = {};
  if (major) where.majorDeclaredAt = { not: null };

  if (filter === 'mine') {
    where.assigneeId = assigneeId ?? undefined;
    where.status = { in: activeIncidentStatuses() };
  } else if (filter === 'all_open') {
    where.status = { in: activeIncidentStatuses() };
  } else if (filter === 'critical_focus') {
    where.status = { in: activeIncidentStatuses() };
    where.OR = [{ urgency: 'HIGH' }, { priority: 'P1' }];
  } else if (filter === 'muted') {
    where.status = { in: mutedIncidentStatuses() };
  } else if (filter === 'open') {
    where.status = 'OPEN';
  } else if (filter === 'acknowledged') {
    where.status = 'ACKNOWLEDGED';
  } else if (filter === 'resolved') {
    where.status = 'RESOLVED';
  } else if (filter === 'snoozed') {
    where.status = 'SNOOZED';
  } else if (filter === 'suppressed') {
    where.status = 'SUPPRESSED';
  }

  if (status && filter === 'all') {
    where.status = status;
  }

  if (assignee && filter !== 'mine') {
    where.assigneeId = assignee.toLowerCase() === 'unassigned' ? null : assignee;
  }

  if (serviceId) {
    where.serviceId = serviceId;
  }

  if (createdAfter || createdBefore) {
    where.createdAt = {
      ...(createdAfter ? { gte: createdAfter } : {}),
      ...(createdBefore ? { lte: createdBefore } : {}),
    };
  }

  if (search) {
    const searchConditions: Prisma.IncidentWhereInput[] = [
      { title: { contains: search, mode: 'insensitive' } },
      { description: { contains: search, mode: 'insensitive' } },
      { id: { contains: search, mode: 'insensitive' } },
    ];
    if (where.OR) {
      where.AND = [{ OR: where.OR }, { OR: searchConditions }];
      delete where.OR;
    } else {
      where.OR = searchConditions;
    }
  }

  if (priority && priority !== 'all') {
    where.priority = priority;
  }

  if (urgency && urgency !== 'all') {
    const urgencyValue = urgency.toUpperCase() as IncidentUrgency;
    if (urgencyValue === 'LOW' || urgencyValue === 'MEDIUM' || urgencyValue === 'HIGH') {
      where.urgency = urgencyValue;
    }
  }

  return where;
}

export function buildIncidentOrderBy(
  sort: IncidentListSort
): Prisma.IncidentOrderByWithRelationInput[] {
  // `id` is the unique tiebreaker so offset pages never duplicate or skip rows.
  if (sort === 'oldest') {
    return [{ createdAt: 'asc' }, { id: 'asc' }];
  }
  if (sort === 'updated') {
    return [{ updatedAt: 'desc' }, { id: 'desc' }];
  }
  if (sort === 'status') {
    return [{ status: 'asc' }, { createdAt: 'desc' }, { id: 'desc' }];
  }
  if (sort === 'priority') {
    return [{ priority: { sort: 'asc', nulls: 'last' } }, { createdAt: 'desc' }, { id: 'desc' }];
  }
  return [{ createdAt: 'desc' }, { id: 'desc' }];
}

export const incidentListSelect = {
  automationTraces: { select: { incidentId: true }, take: 1 },
  automationDecision: { select: { incidentId: true } },
  ...incidentSlaSelect,
  id: true,
  title: true,
  automationSourceRestricted: true,
  status: true,
  escalationStatus: true,
  currentEscalationStep: true,
  nextEscalationAt: true,
  priority: true,
  urgency: true,
  majorDeclaredAt: true,
  createdAt: true,
  acknowledgedAt: true,
  resolvedAt: true,
  assigneeId: true,
  teamId: true,
  service: {
    select: {
      id: true,
      name: true,
      // Step count for the escalation badge ("Step 1 of 2" / "Awaiting acknowledgement").
      // shortcut: uses the service policy, not a LIVE automation-decision override policy;
      // read the routing snapshot if overrides with a different step count become common.
      policy: { select: { _count: { select: { steps: true } } } },
    },
  },
  team: {
    select: {
      id: true,
      name: true,
    },
  },
  assignee: {
    select: {
      id: true,
      name: true,
      email: true,
      avatarUrl: true,
      gender: true,
    },
  },
} satisfies Prisma.IncidentSelect;
