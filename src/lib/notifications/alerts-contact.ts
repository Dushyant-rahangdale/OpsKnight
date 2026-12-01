import crypto from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import prisma from '@/lib/prisma';
import { logger } from '@/lib/logger';
import { getBaseUrl } from '@/lib/env-validation';
import { getNextAuthSecret } from '@/lib/secret-manager';
import { createInAppNotifications } from '@/lib/in-app-notifications';
import { getSMSConfig, getVoiceConfig, getWhatsAppConfig } from '@/lib/notification-providers';

/**
 * "OpsKnight Alerts" contact card: every number OpsKnight calls or texts from, so a responder can
 * save it once and let pages through Do Not Disturb. Numbers come from provider configuration only.
 */

export type AlertsContactChannel = 'VOICE' | 'SMS' | 'WHATSAPP';
export type AlertsContactNumber = { number: string; channels: AlertsContactChannel[] };

export const ALERTS_CONTACT_NAME = 'OpsKnight Alerts';
/** Signed download links (the QR code) live this long. */
export const ALERTS_CONTACT_LINK_TTL_MS = 10 * 60 * 1000;
const LAST_HASH_CONFIG_KEY = 'alerts_contact_numbers_hash';
const NOTICE_BATCH = 500;

/** "whatsapp:+1 (555) 010-0000" -> "+15550100000"; null when it is not a phone number. */
export function normalizePhoneNumber(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const stripped = raw.trim().replace(/^whatsapp:/i, '');
  const digits = stripped.replace(/[\s().-]/g, '');
  if (!/^\+?[0-9]{5,15}$/.test(digits)) return null;
  return digits.startsWith('+') ? digits : `+${digits}`;
}

/** Deduplicated, stably ordered numbers, each with every channel that uses it. */
export function collectAlertsContactNumbers(
  sources: Array<{ channel: AlertsContactChannel; number: unknown }>
): AlertsContactNumber[] {
  const byNumber = new Map<string, Set<AlertsContactChannel>>();
  for (const source of sources) {
    const number = normalizePhoneNumber(source.number);
    if (!number) continue;
    const channels = byNumber.get(number) ?? new Set<AlertsContactChannel>();
    channels.add(source.channel);
    byNumber.set(number, channels);
  }
  const order: AlertsContactChannel[] = ['VOICE', 'SMS', 'WHATSAPP'];
  return [...byNumber.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([number, channels]) => ({
      number,
      channels: order.filter(channel => channels.has(channel)),
    }));
}

/** Read from the enabled voice / SMS / WhatsApp providers. Empty: the card is hidden. */
export async function getAlertsContactNumbers(): Promise<AlertsContactNumber[]> {
  const [voice, sms, whatsapp] = await Promise.all([
    getVoiceConfig(),
    getSMSConfig(),
    getWhatsAppConfig(),
  ]);
  return collectAlertsContactNumbers([
    { channel: 'VOICE', number: voice.enabled ? voice.fromNumber : null },
    // AWS SNS sends from a pooled origination identity, so it has no number to save.
    { channel: 'SMS', number: sms.enabled && sms.provider === 'twilio' ? sms.fromNumber : null },
    { channel: 'WHATSAPP', number: whatsapp.enabled ? whatsapp.whatsappNumber : null },
  ]);
}

/** Identity of the number set; it changes only when a number is added or removed. */
export function alertsContactHash(numbers: AlertsContactNumber[]): string {
  return crypto
    .createHash('sha256')
    .update(numbers.map(entry => entry.number).join(','))
    .digest('hex')
    .slice(0, 32);
}

// --- vCard (RFC 6350 line rules) -------------------------------------------------------------

/** Escape a TEXT value: backslash, comma, semicolon and newlines (RFC 6350 §3.4). */
export function escapeVCardText(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;')
    .replace(/\r\n|\r|\n/g, '\\n');
}

/** Fold a content line at 75 octets with CRLF + space, never splitting a UTF-8 character (§3.2). */
export function foldVCardLine(line: string): string {
  const parts: string[] = [];
  let current = '';
  let currentBytes = 0;
  for (const char of line) {
    const bytes = Buffer.byteLength(char, 'utf8');
    // Continuation lines start with a space, which counts toward their 75 octets.
    const limit = parts.length === 0 ? 75 : 74;
    if (currentBytes + bytes > limit) {
      parts.push(current);
      current = '';
      currentBytes = 0;
    }
    current += char;
    currentBytes += bytes;
  }
  parts.push(current);
  return parts.join('\r\n ');
}

const CHANNEL_TEL_TYPES = new Map<AlertsContactChannel, string>([
  ['VOICE', 'voice'],
  ['SMS', 'text'],
  ['WHATSAPP', 'text'],
]);

/**
 * vCard 3.0 body. The line syntax (CRLF, folding, escaping) is RFC 6350's; the version is 3.0
 * because iOS and Android contact import read 3.0 PHOTO data reliably and 4.0 data: URIs not.
 */
export function buildAlertsVCard(input: {
  numbers: AlertsContactNumber[];
  photoPngBase64?: string | null;
  note?: string;
}): string {
  const lines = [
    'BEGIN:VCARD',
    'VERSION:3.0',
    `FN:${escapeVCardText(ALERTS_CONTACT_NAME)}`,
    `N:${escapeVCardText(ALERTS_CONTACT_NAME)};;;;`,
    'ORG:OpsKnight',
    ...input.numbers.map(entry => {
      const types = [
        ...new Set(entry.channels.map(channel => CHANNEL_TEL_TYPES.get(channel) ?? 'text')),
      ];
      return `TEL;TYPE=${['work', ...types].join(',')}:${entry.number}`;
    }),
    ...(input.note ? [`NOTE:${escapeVCardText(input.note)}`] : []),
    // This instance, so tapping the contact's link opens the console that pages you.
    `URL:${getBaseUrl()}/`,
    ...(input.photoPngBase64 ? [`PHOTO;ENCODING=b;TYPE=PNG:${input.photoPngBase64}`] : []),
    'END:VCARD',
  ];
  return `${lines.map(foldVCardLine).join('\r\n')}\r\n`;
}

let logoCache: Promise<string | null> | undefined;

/** The small email logo (87x96, ~6 KB), so the card stays tiny. Omitted when unreadable. */
export function alertsContactPhoto(): Promise<string | null> {
  logoCache ??= readFile(path.join(process.cwd(), 'public/images/email/opsknight-logo@2x.png'))
    .then(buffer => buffer.toString('base64'))
    .catch(error => {
      logger.warn('alerts_contact.photo_unavailable', {
        error: error instanceof Error ? error.message : String(error),
      });
      return null;
    });
  return logoCache;
}

// --- Signed download link (QR code) ----------------------------------------------------------

async function signature(userId: string, expiresAt: number): Promise<string> {
  const key = crypto
    .createHmac('sha256', await getNextAuthSecret())
    .update('opsknight:alerts-contact-link:v1')
    .digest();
  return crypto.createHmac('sha256', key).update(`${userId}.${expiresAt}`).digest('base64url');
}

/** Token for a phone that is not signed in: bound to the user, expiring in ten minutes. */
export async function createAlertsContactToken(userId: string, now = Date.now()): Promise<string> {
  const expiresAt = now + ALERTS_CONTACT_LINK_TTL_MS;
  const encodedUser = Buffer.from(userId).toString('base64url');
  return `${encodedUser}.${expiresAt}.${await signature(userId, expiresAt)}`;
}

/** The user id the token was issued to, or null when it is malformed, forged or expired. */
export async function verifyAlertsContactToken(
  token: string,
  now = Date.now()
): Promise<string | null> {
  const [encodedUser, expiry, given, extra] = token.split('.');
  if (!encodedUser || !expiry || !given || extra !== undefined) return null;
  if (!/^[0-9]{1,15}$/.test(expiry)) return null;
  const expiresAt = Number(expiry);
  if (expiresAt <= now || expiresAt > now + ALERTS_CONTACT_LINK_TTL_MS) return null;
  const userId = Buffer.from(encodedUser, 'base64url').toString('utf8');
  if (!userId || userId.length > 64) return null;
  const expected = Buffer.from(await signature(userId, expiresAt));
  const actual = Buffer.from(given);
  if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) return null;
  return userId;
}

// --- "Numbers changed" notice -----------------------------------------------------------------

/**
 * Cron: when the number set changes, tell every user who saved an older card, once per user per
 * set (deterministic notification ids). A stored fence keeps unchanged ticks to one small read.
 */
export async function notifyAlertsContactChanges(): Promise<number> {
  const numbers = await getAlertsContactNumbers();
  if (numbers.length === 0) return 0;
  const numberSet = alertsContactHash(numbers);
  const fence = await prisma.systemConfig.findUnique({ where: { key: LAST_HASH_CONFIG_KEY } });
  if ((fence?.value as { hash?: string } | null)?.hash === numberSet) return 0;

  let notified = 0;
  let cursor: string | undefined;
  for (;;) {
    const stale = await prisma.userAlertsContact.findMany({
      where: {
        user: { status: 'ACTIVE' },
        NOT: { numbersHash: numberSet },
      },
      select: { userId: true },
      orderBy: { userId: 'asc' },
      take: NOTICE_BATCH,
      ...(cursor ? { skip: 1, cursor: { userId: cursor } } : {}),
    });
    if (stale.length === 0) break;
    await createInAppNotifications({
      userIds: stale.map(row => row.userId),
      type: 'SYSTEM',
      title: 'OpsKnight numbers changed',
      message:
        'The numbers OpsKnight calls and texts from have changed. Update your OpsKnight Alerts contact so pages still get through Do Not Disturb.',
      entityType: 'ALERTS_CONTACT',
      entityId: numberSet,
      dedupeKey: `alerts-contact-numbers:${numberSet}`,
    });
    notified += stale.length;
    cursor = stale[stale.length - 1].userId;
    if (stale.length < NOTICE_BATCH) break;
  }

  await prisma.systemConfig.upsert({
    where: { key: LAST_HASH_CONFIG_KEY },
    create: { key: LAST_HASH_CONFIG_KEY, value: { hash: numberSet } },
    update: { value: { hash: numberSet } },
  });
  return notified;
}
