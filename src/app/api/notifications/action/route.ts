import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { logger } from '@/lib/logger';
import { readIntegrationBody } from '@/lib/integrations/request-security';
import { verifyNotificationActionToken } from '@/lib/notifications/action-token';
import { applyNotificationAction, remoteActionMessage } from '@/lib/notifications/remote-actions';
import { userMayActOnIncident } from '@/lib/access/user-incident-access';
import { AUTHORIZATION_ACTIONS } from '@/lib/authorization-policy';

const escape = (value: string) => value.replace(/[&<>"']/g, char => `&#${char.charCodeAt(0)};`);

function page(title: string, body: string, status = 200) {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${escape(title)}</title><style>body{font-family:system-ui,sans-serif;max-width:32rem;margin:3rem auto;padding:0 1rem;color:#111;background:#fff}button{font:inherit;padding:.6rem 1.2rem;border-radius:.4rem;border:0;background:#111;color:#fff;cursor:pointer}@media (prefers-color-scheme:dark){body{color:#eee;background:#111}button{background:#eee;color:#111}}</style></head><body><h1>${escape(title)}</h1>${body}</body></html>`;
  return new NextResponse(html, {
    status,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'referrer-policy': 'no-referrer',
    },
  });
}

const expired = () =>
  page(
    'Link expired',
    '<p>This link has expired or is invalid. Open OpsKnight to act on the incident.</p>',
    410
  );

/**
 * GET only shows a confirmation page: mail scanners prefetch links, so nothing changes until the
 * person presses the button. The POST is authorised by the signed token alone (no cookies, so no
 * CSRF surface) and the token nonce makes it single-use.
 */
export async function GET(request: NextRequest) {
  const token = request.nextUrl.searchParams.get('token') || '';
  const claims = verifyNotificationActionToken(token);
  if (!claims) return expired();
  const notification = await prisma.notification.findFirst({
    where: { id: claims.notificationId, userId: claims.userId },
    select: { incident: { select: { id: true, title: true, status: true } } },
  });
  if (!notification?.incident) return expired();
  // The link outlives access: someone who can no longer open the incident must not see its title.
  if (
    !(await userMayActOnIncident(
      claims.userId,
      notification.incident.id,
      AUTHORIZATION_ACTIONS.INCIDENT_READ
    ))
  )
    return expired();
  const verb = claims.action === 'ACKNOWLEDGE' ? 'Acknowledge' : 'Resolve';
  return page(
    `${verb} incident?`,
    `<p><strong>${escape(notification.incident.title)}</strong></p><p>Current status: ${escape(notification.incident.status)}</p><form method="post"><input type="hidden" name="token" value="${escape(token)}"><button type="submit">${verb}</button></form>`
  );
}

export async function POST(request: NextRequest) {
  try {
    const params = new URLSearchParams(await readIntegrationBody(request, 8 * 1024));
    const claims = verifyNotificationActionToken(params.get('token') || '');
    if (!claims) return expired();
    const result = await applyNotificationAction({
      notificationId: claims.notificationId,
      userId: claims.userId,
      action: claims.action,
      via: 'LINK',
      replayKey: `link:${claims.nonce}`,
    });
    const message = remoteActionMessage(claims.action, result).replace(/^OpsKnight: /, '');
    return page(
      result.outcome === 'DONE' ? 'Done' : 'Nothing changed',
      `<p>${escape(message)}</p>`
    );
  } catch (error) {
    logger.error('notifications.action_link_failed', { error });
    return page('Something went wrong', '<p>Open OpsKnight to act on the incident.</p>', 500);
  }
}
