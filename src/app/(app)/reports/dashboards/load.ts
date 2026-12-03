import 'server-only';

import { redirect } from 'next/navigation';
import {
  dashboardUserReadWhere,
  serviceReadWhere,
  teamReadWhere,
} from '@/lib/authorization-filters';
import { CAPABILITIES } from '@/lib/authorization';
import { actorHasCapability, type AuthorizationActor } from '@/lib/authorization-policy';
import { dashboardReadWhere } from '@/lib/api-v2/dashboards';
import prisma from '@/lib/prisma';
import type { ReportAccess } from '@/lib/reports/catalog';
import { readableBusinessServices } from '@/lib/reports/filter-options';
import { canSeeAccess } from '@/lib/reports/resolve';
import { opsHelpersOn } from '@/lib/intelligence/helpers/on-demand';

const OPTION_LIMIT = 500;
const PRIORITIES = ['P1', 'P2', 'P3', 'P4', 'P5'];
const ACCESS: ReportAccess[] = ['reader', 'runbooks', 'statusPages', 'admin'];

/** Everything the dashboard workspace needs besides the dashboard itself. */
export async function loadWorkspaceContext(actor: AuthorizationActor, teamFilter: string[]) {
  const [teams, services, users, dashboards, businessServices, aiSummary] = await Promise.all([
    prisma.team.findMany({
      where: teamReadWhere(actor),
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
      take: OPTION_LIMIT,
    }),
    prisma.service.findMany({
      where: {
        AND: [serviceReadWhere(actor), teamFilter.length ? { teamId: { in: teamFilter } } : {}],
      },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
      take: OPTION_LIMIT,
    }),
    prisma.user.findMany({
      where: dashboardUserReadWhere(actor),
      select: { id: true, name: true, email: true },
      orderBy: { name: 'asc' },
      take: OPTION_LIMIT,
    }),
    prisma.dashboard.findMany({
      where: { AND: [{ isTemplate: false }, dashboardReadWhere(actor)] },
      select: { id: true, name: true },
      orderBy: { updatedAt: 'desc' },
      take: 50,
    }),
    readableBusinessServices(actor),
    opsHelpersOn().catch(() => false),
  ]);
  return {
    filterOptions: {
      teams,
      services,
      users: users.map(user => ({ id: user.id, name: user.name || user.email })),
      priorities: PRIORITIES,
      businessServices,
    },
    access: ACCESS.filter(access => canSeeAccess(actor, access)),
    canManage: actorHasCapability(actor, CAPABILITIES.REPORT_MANAGE),
    aiSummary,
    myTeams: teams.filter(team => actor.teamIds.includes(team.id)),
    dashboards,
  };
}

/**
 * Query keys that drive the page, not the numbers: edit mode, TV mode and playlist, and the links Squire
 * prepares (`add` widgets, open the `schedule` dialog). They never count as filters.
 */
const UI_FLAGS: readonly string[] = ['edit', 'present', 'rotate', 'add', 'schedule'];

/** With no filters in the URL, open the dashboard's saved filters (so the filter bar shows them). */
export function redirectToSavedFilters(
  path: string,
  raw: Record<string, string | string[] | undefined>,
  saved: string
) {
  const keys = Object.keys(raw).filter(key => !UI_FLAGS.includes(key));
  if (keys.length === 0 && saved) {
    const extra = new URLSearchParams();
    for (const key of UI_FLAGS) {
      // eslint-disable-next-line security/detect-object-injection -- fixed keys
      const value = raw[key];
      if (typeof value === 'string') extra.set(key, value);
    }
    const tail = extra.toString();
    redirect(`${path}?${saved}${tail ? `&${tail}` : ''}`);
  }
}

/** The filter part of the URL (without UI flags), as a canonical query string input. */
export function filterQuery(raw: Record<string, string | string[] | undefined>): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(raw)) {
    if (UI_FLAGS.includes(key)) continue;
    for (const item of Array.isArray(value) ? value : value === undefined ? [] : [value])
      query.append(key, item);
  }
  return query.toString();
}
