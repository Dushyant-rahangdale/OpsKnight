import 'server-only';

import { createHash, randomBytes } from 'node:crypto';
import { logAudit } from '@/lib/audit';
import { resolveUserActor } from '@/lib/authorization-actors';
import { CAPABILITIES } from '@/lib/authorization';
import {
  actorHasCapability,
  authorize,
  AUTHORIZATION_ACTIONS,
  type AuthorizationActor,
} from '@/lib/authorization-policy';
import { AppError } from '@/lib/errors';
import prisma from '@/lib/prisma';
import { getCatalogEntry } from './catalog';
import type { DashboardWidgetView, WidgetResult } from './dashboard-model';
import { getDashboard } from './dashboards';
import { resolveWidgets } from './resolve';

/**
 * Read-only dashboard links for wallboards and people without a login. Off until an
 * administrator turns them on. Only the token's SHA-256 is stored; every link expires (at most
 * 90 days) and can be revoked. A link renders as its creator, so it never shows more than they
 * can see now and stops working when they lose access, and it leaves out widgets that name
 * people or incidents and workspace-wide admin numbers.
 */

export const SHARE_SETTING_KEY = 'reports.publicDashboardLinks';
export const MAX_LINK_DAYS = 90;
const MAX_LINKS_PER_DASHBOARD = 10;
const TOKEN_PATTERN = /^odl_[A-Za-z0-9_-]{30,80}$/;

/** Widgets that carry names of people, incident titles or change text stay off public links. */
const PRIVATE_WIDGETS = new Set(['recurringIncidents', 'riskiestChanges', 'responderLoad']);

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

export async function isShareLinksEnabled(): Promise<boolean> {
  const row = await prisma.systemConfig.findUnique({ where: { key: SHARE_SETTING_KEY } });
  const value = row?.value as { enabled?: unknown } | null | undefined;
  return value?.enabled === true;
}

export async function setShareLinksEnabled(actor: AuthorizationActor, enabled: boolean) {
  if (!actorHasCapability(actor, CAPABILITIES.ADMIN_MANAGE)) {
    throw new AppError({
      code: 'AUTHORIZATION_DENIED',
      userMessage: 'Only administrators can change this.',
    });
  }
  await prisma.systemConfig.upsert({
    where: { key: SHARE_SETTING_KEY },
    create: { key: SHARE_SETTING_KEY, value: { enabled }, updatedBy: actor.id },
    update: { value: { enabled }, updatedBy: actor.id },
  });
  if (!enabled) {
    // Turning the feature off stops every existing link at once.
    await prisma.dashboardShareLink.updateMany({
      where: { revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }
  await logAudit({
    action: 'dashboard_share.setting_changed',
    entityType: 'SYSTEM_CONFIG',
    entityId: SHARE_SETTING_KEY,
    actorId: actor.id,
    source: 'UI',
    newValue: { enabled },
  });
}

export type ShareLinkView = {
  id: string;
  hint: string;
  createdAt: string;
  expiresAt: string | null;
  lastViewedAt: string | null;
  createdBy: string | null;
};

async function ownedDashboard(actor: AuthorizationActor, dashboardId: string) {
  if (!actorHasCapability(actor, CAPABILITIES.REPORT_MANAGE)) {
    throw new AppError({
      code: 'AUTHORIZATION_DENIED',
      userMessage: 'You need permission to manage reports.',
    });
  }
  const dashboard = await prisma.dashboard.findFirst({
    where: { id: dashboardId, userId: actor.id },
    select: { id: true },
  });
  if (!dashboard) {
    throw new AppError({
      code: 'AUTHORIZATION_DENIED',
      userMessage: 'Only the owner can create links.',
    });
  }
  return dashboard;
}

export async function listShareLinks(
  actor: AuthorizationActor,
  dashboardId: string
): Promise<ShareLinkView[]> {
  const rows = await prisma.dashboardShareLink.findMany({
    where: {
      dashboardId,
      revokedAt: null,
      OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
      dashboard: { userId: actor.id },
    },
    orderBy: { createdAt: 'desc' },
    include: { createdBy: { select: { name: true } } },
  });
  return rows.map(row => ({
    id: row.id,
    hint: row.hint,
    createdAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt?.toISOString() ?? null,
    lastViewedAt: row.lastViewedAt?.toISOString() ?? null,
    createdBy: row.createdBy.name,
  }));
}

/** Returns the token once; afterwards only its hash exists. */
export async function createShareLink(
  actor: AuthorizationActor,
  dashboardId: string,
  days: number
) {
  if (!(await isShareLinksEnabled())) {
    throw new AppError({
      code: 'RESOURCE_CONFLICT',
      userMessage:
        'Public dashboard links are turned off. An administrator can turn them on under Analytics → Scheduled.',
    });
  }
  await ownedDashboard(actor, dashboardId);
  const active = await prisma.dashboardShareLink.count({
    where: {
      dashboardId,
      revokedAt: null,
      OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
    },
  });
  if (active >= MAX_LINKS_PER_DASHBOARD) {
    throw new AppError({
      code: 'VALIDATION_FAILED',
      userMessage: 'Revoke an old link before creating another.',
    });
  }
  const token = `odl_${randomBytes(32).toString('base64url')}`;
  const expiresAt = new Date(
    Date.now() + Math.min(Math.max(Math.round(days), 1), MAX_LINK_DAYS) * 86_400_000
  );
  const link = await prisma.dashboardShareLink.create({
    data: {
      dashboardId,
      createdById: actor.id,
      tokenHash: hashToken(token),
      hint: token.slice(-4),
      expiresAt,
    },
    select: { id: true },
  });
  await logAudit({
    action: 'dashboard_share.created',
    entityType: 'DASHBOARD',
    entityId: dashboardId,
    actorId: actor.id,
    source: 'UI',
    details: { linkId: link.id, expiresAt: expiresAt.toISOString() },
  });
  return { id: link.id, token, expiresAt: expiresAt.toISOString() };
}

export async function revokeShareLink(actor: AuthorizationActor, linkId: string) {
  const link = await prisma.dashboardShareLink.findFirst({
    where: { id: linkId, dashboard: { userId: actor.id } },
    select: { id: true, dashboardId: true },
  });
  if (!link) throw new AppError({ code: 'RESOURCE_NOT_FOUND', userMessage: 'Link not found.' });
  await prisma.dashboardShareLink.update({
    where: { id: link.id },
    data: { revokedAt: new Date() },
  });
  await logAudit({
    action: 'dashboard_share.revoked',
    entityType: 'DASHBOARD',
    entityId: link.dashboardId,
    actorId: actor.id,
    source: 'UI',
    details: { linkId },
  });
}

export function isPublicWidget(widget: Pick<DashboardWidgetView, 'metricKey'>): boolean {
  const entry = getCatalogEntry(widget.metricKey);
  return Boolean(entry && entry.access === 'reader' && !PRIVATE_WIDGETS.has(entry.id));
}

/** Removes links into the app from table rows: a public viewer cannot follow them. */
function stripLinks(result: WidgetResult): WidgetResult {
  if (result.ok && result.data.kind === 'number' && result.data.why) {
    const { why: _why, ...data } = result.data;
    return { ...result, data };
  }
  if (!result.ok || result.data.kind !== 'table') return result;
  return {
    ...result,
    data: { ...result.data, rows: result.data.rows.map(({ href: _href, ...row }) => row) },
  };
}

/**
 * The dashboard behind a token, rendered as its creator. Null for any bad, expired, revoked or
 * disabled token, indistinguishably.
 */
export async function resolveSharedDashboard(token: string) {
  if (!TOKEN_PATTERN.test(token) || !(await isShareLinksEnabled())) return null;
  const link = await prisma.dashboardShareLink.findUnique({
    where: { tokenHash: hashToken(token) },
  });
  if (!link || link.revokedAt || (link.expiresAt && link.expiresAt <= new Date())) return null;
  const creator: AuthorizationActor | null = await resolveUserActor(link.createdById);
  if (
    !creator ||
    creator.status !== 'ACTIVE' ||
    !authorize({ actor: creator, action: AUTHORIZATION_ACTIONS.REPORT_READ }).allowed
  )
    return null;
  const dashboard = await getDashboard(creator, link.dashboardId);
  if (!dashboard || dashboard.owner.id !== creator.id) return null;
  const widgets = dashboard.widgets.filter(
    widget => isPublicWidget(widget) || getCatalogEntry(widget.metricKey)?.shape === 'note'
  );
  const results = await resolveWidgets(creator, dashboard.filters, widgets, null);
  // At most one write a minute per link.
  if (!link.lastViewedAt || Date.now() - link.lastViewedAt.getTime() > 60_000) {
    await prisma.dashboardShareLink
      .update({ where: { id: link.id }, data: { lastViewedAt: new Date() } })
      .catch(() => undefined);
  }
  return {
    name: dashboard.name,
    description: dashboard.description,
    filters: dashboard.filters,
    widgets,
    results: Object.fromEntries(
      Object.entries(results).map(([id, result]) => [id, stripLinks(result)])
    ),
    hidden: dashboard.widgets.length - widgets.length,
    expiresAt: link.expiresAt?.toISOString() ?? null,
  };
}
