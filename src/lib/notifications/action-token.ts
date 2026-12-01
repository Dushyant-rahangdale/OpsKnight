import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export type NotificationLinkAction = 'ACKNOWLEDGE' | 'RESOLVE';

export type NotificationActionClaims = {
  notificationId: string;
  userId: string;
  action: NotificationLinkAction;
  expiresAt: number;
  nonce: string;
  purpose: 'notification-action';
};

/** Email action links are short-lived: a page is either answered quickly or escalates anyway. */
export const NOTIFICATION_ACTION_TTL_MS = 60 * 60_000;

function signingSecret(): string {
  const secret = process.env.NOTIFICATION_ACTION_SIGNING_SECRET || process.env.NEXTAUTH_SECRET;
  if (!secret || secret.length < 32)
    throw new Error(
      'NOTIFICATION_ACTION_SIGNING_SECRET or NEXTAUTH_SECRET must be at least 32 characters'
    );
  return secret;
}

const sign = (payload: string) =>
  createHmac('sha256', signingSecret())
    .update(`notification-action.${payload}`)
    .digest('base64url');

export function createNotificationActionToken(
  input: Pick<NotificationActionClaims, 'notificationId' | 'userId' | 'action'>,
  now = Date.now()
): string {
  const claims: NotificationActionClaims = {
    ...input,
    expiresAt: now + NOTIFICATION_ACTION_TTL_MS,
    nonce: randomBytes(16).toString('hex'),
    purpose: 'notification-action',
  };
  const payload = Buffer.from(JSON.stringify(claims)).toString('base64url');
  return `${payload}.${sign(payload)}`;
}

export function verifyNotificationActionToken(
  token: string,
  now = Date.now()
): NotificationActionClaims | null {
  if (token.length > 2048) return null;
  const [payload, signature, extra] = token.split('.');
  if (!payload || !signature || extra !== undefined) return null;
  const actual = Buffer.from(signature);
  const expected = Buffer.from(sign(payload));
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
  try {
    const claims = JSON.parse(
      Buffer.from(payload, 'base64url').toString('utf8')
    ) as NotificationActionClaims;
    if (
      claims.purpose !== 'notification-action' ||
      typeof claims.notificationId !== 'string' ||
      typeof claims.userId !== 'string' ||
      (claims.action !== 'ACKNOWLEDGE' && claims.action !== 'RESOLVE') ||
      typeof claims.nonce !== 'string' ||
      !Number.isFinite(claims.expiresAt) ||
      claims.expiresAt <= now
    )
      return null;
    return claims;
  } catch {
    return null;
  }
}

/**
 * Four-digit code printed in an SMS page so a reply can name it among several recent pages. Keyed
 * from the server secret so it cannot be computed from a notification id; the sender's number
 * (vouched for by the Twilio signature) stays the identity.
 */
export function smsReplyCode(notificationId: string): string {
  const digest = createHmac('sha256', `sms-reply.${signingSecret()}`)
    .update(notificationId)
    .digest();
  return String(digest.readUInt32BE(0) % 1_000_000).padStart(6, '0');
}
