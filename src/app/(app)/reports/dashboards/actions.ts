'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { AppError } from '@/lib/errors';
import { logger } from '@/lib/logger';
import { getCurrentAuthorizationActor } from '@/lib/rbac';
import { getTemplate } from '@/lib/reports/dashboard-templates';
import {
  createDashboard,
  deleteDashboard,
  dismissMigrationNotice,
  duplicateDashboard,
  renameDashboard,
  saveDashboard,
  setDashboardVisibility,
  setDefaultDashboard,
  type DashboardFields,
} from '@/lib/reports/dashboards';

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string; conflict?: boolean };

const id = z.string().min(1).max(64);

async function run<T extends object>(label: string, work: () => Promise<T>): Promise<Result<T>> {
  try {
    const value = await work();
    revalidatePath('/reports/dashboards');
    return { ok: true, ...value };
  } catch (error) {
    if (error instanceof AppError) {
      return {
        ok: false,
        error: error.action ? `${error.userMessage} ${error.action}` : error.userMessage,
        conflict: error.code === 'PRECONDITION_FAILED',
      };
    }
    if (error instanceof z.ZodError) {
      return { ok: false, error: error.issues[0]?.message ?? 'Some values are not valid.' };
    }
    logger.error(`reports.dashboard_${label}_failed`, {
      error: error instanceof Error ? error.message : String(error),
    });
    return { ok: false, error: 'Something went wrong. Try again.' };
  }
}

export async function createDashboardAction(input: {
  name: string;
  templateId?: string | null;
  fields?: Omit<DashboardFields, 'name'>;
}): Promise<Result<{ id: string }>> {
  return run('create', async () => {
    const actor = await getCurrentAuthorizationActor();
    const template = input.templateId ? getTemplate(input.templateId) : undefined;
    return createDashboard(actor, {
      name: input.name,
      description: input.fields?.description ?? template?.description ?? null,
      filters: input.fields?.filters ?? template?.filters,
      refreshSeconds: input.fields?.refreshSeconds,
      widgets: input.fields?.widgets ?? template?.widgets ?? [],
      templateId: template?.id ?? null,
    });
  });
}

export async function saveDashboardAction(
  dashboardId: string,
  fields: DashboardFields,
  expectedRevision: number | null
): Promise<Result<{ revision: number }>> {
  return run('save', async () => {
    const actor = await getCurrentAuthorizationActor();
    const result = await saveDashboard(actor, id.parse(dashboardId), fields, expectedRevision);
    revalidatePath(`/reports/dashboards/${dashboardId}`);
    return result;
  });
}

export async function duplicateDashboardAction(
  dashboardId: string
): Promise<Result<{ id: string }>> {
  return run('duplicate', async () =>
    duplicateDashboard(await getCurrentAuthorizationActor(), id.parse(dashboardId))
  );
}

export async function deleteDashboardAction(dashboardId: string): Promise<Result> {
  return run('delete', async () => {
    await deleteDashboard(await getCurrentAuthorizationActor(), id.parse(dashboardId));
    return {};
  });
}

export async function setDefaultDashboardAction(dashboardId: string | null): Promise<Result> {
  return run('default', async () => {
    await setDefaultDashboard(
      await getCurrentAuthorizationActor(),
      dashboardId === null ? null : id.parse(dashboardId)
    );
    return {};
  });
}

export async function renameDashboardAction(
  dashboardId: string,
  name: string,
  description?: string | null
): Promise<Result> {
  return run('rename', async () => {
    await renameDashboard(
      await getCurrentAuthorizationActor(),
      id.parse(dashboardId),
      name,
      description
    );
    revalidatePath(`/reports/dashboards/${dashboardId}`);
    return {};
  });
}

export async function setDashboardVisibilityAction(
  dashboardId: string,
  visibility: 'PRIVATE' | 'TEAM' | 'PUBLIC',
  teamId: string | null
): Promise<Result> {
  return run('visibility', async () => {
    await setDashboardVisibility(
      await getCurrentAuthorizationActor(),
      id.parse(dashboardId),
      z.enum(['PRIVATE', 'TEAM', 'PUBLIC']).parse(visibility),
      teamId === null ? null : id.parse(teamId)
    );
    revalidatePath(`/reports/dashboards/${dashboardId}`);
    return {};
  });
}

export async function dismissMigrationNoticeAction(dashboardId: string): Promise<Result> {
  return run('notice', async () => {
    await dismissMigrationNotice(await getCurrentAuthorizationActor(), id.parse(dashboardId));
    return {};
  });
}

// ---------------------------------------------------------------- share links

export async function createShareLinkAction(
  dashboardId: string,
  days: number
): Promise<Result<{ id: string; url: string; expiresAt: string }>> {
  return run('share_create', async () => {
    const { createShareLink } = await import('@/lib/reports/share-links');
    const { getBaseUrl } = await import('@/lib/env-validation');
    const link = await createShareLink(
      await getCurrentAuthorizationActor(),
      id.parse(dashboardId),
      z.number().int().min(1).max(90).parse(days)
    );
    return {
      id: link.id,
      url: `${getBaseUrl()}/dashboard-share/${link.token}`,
      expiresAt: link.expiresAt,
    };
  });
}

export async function revokeShareLinkAction(linkId: string): Promise<Result> {
  return run('share_revoke', async () => {
    const { revokeShareLink } = await import('@/lib/reports/share-links');
    await revokeShareLink(await getCurrentAuthorizationActor(), id.parse(linkId));
    return {};
  });
}

export async function setShareLinksEnabledAction(enabled: boolean): Promise<Result> {
  return run('share_setting', async () => {
    const { setShareLinksEnabled } = await import('@/lib/reports/share-links');
    await setShareLinksEnabled(await getCurrentAuthorizationActor(), z.boolean().parse(enabled));
    revalidatePath('/reports/schedules');
    return {};
  });
}

// ---------------------------------------------------------------- schedules

export async function saveScheduleAction(
  dashboardId: string,
  scheduleId: string | null,
  input: unknown
): Promise<Result<{ id: string }>> {
  return run('schedule_save', async () => {
    const { upsertSchedule } = await import('@/lib/reports/schedules');
    const result = await upsertSchedule(
      await getCurrentAuthorizationActor(),
      id.parse(dashboardId),
      scheduleId === null ? null : id.parse(scheduleId),
      input
    );
    revalidatePath('/reports/schedules');
    revalidatePath(`/reports/dashboards/${dashboardId}`);
    return result;
  });
}

export async function deleteScheduleAction(scheduleId: string): Promise<Result> {
  return run('schedule_delete', async () => {
    const { deleteSchedule } = await import('@/lib/reports/schedules');
    await deleteSchedule(await getCurrentAuthorizationActor(), id.parse(scheduleId));
    revalidatePath('/reports/schedules');
    return {};
  });
}

export async function leaveScheduleAction(scheduleId: string): Promise<Result> {
  return run('schedule_leave', async () => {
    const { leaveSchedule } = await import('@/lib/reports/schedules');
    await leaveSchedule(await getCurrentAuthorizationActor(), id.parse(scheduleId));
    revalidatePath('/reports/schedules');
    return {};
  });
}

// ---------------------------------------------------------------- AI builder

export async function draftDashboardAction(text: string): Promise<
  Result<{
    draft: {
      name: string;
      filters: string;
      source: 'ai' | 'template';
      templateId?: string;
      widgets: DashboardFields['widgets'];
    };
  }>
> {
  return run('draft', async () => {
    const { checkRateLimit } = await import('@/lib/rate-limit');
    const { draftDashboard, DASHBOARD_PROMPT_MAX } = await import('@/lib/reports/ai-builder');
    const actor = await getCurrentAuthorizationActor();
    const { actorHasCapability } = await import('@/lib/authorization-policy');
    const { CAPABILITIES } = await import('@/lib/authorization');
    if (!actorHasCapability(actor, CAPABILITIES.REPORT_MANAGE)) {
      throw new AppError({
        code: 'AUTHORIZATION_DENIED',
        userMessage: 'You need permission to manage reports.',
      });
    }
    const rate = await checkRateLimit(`reports:draft:${actor.id}`, 10, 60_000);
    if (!rate.allowed) {
      throw new AppError({
        code: 'RATE_LIMIT_EXCEEDED',
        userMessage: 'Too many drafts. Wait a minute and try again.',
      });
    }
    const prompt = z
      .string()
      .trim()
      .min(3, 'Describe the dashboard in a few words.')
      .max(DASHBOARD_PROMPT_MAX)
      .parse(text);
    return { draft: await draftDashboard(actor, prompt) };
  });
}
