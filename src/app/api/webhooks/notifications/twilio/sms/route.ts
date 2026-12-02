import { NextRequest, NextResponse } from 'next/server';
import { getBaseUrl } from '@/lib/env-validation';
import { getAppUrl } from '@/lib/app-url';
import { jsonError } from '@/lib/api-response';
import { getSMSConfig } from '@/lib/notification-providers';
import { readIntegrationBody } from '@/lib/integrations/request-security';
import { logger } from '@/lib/logger';
import { validateTwilioRequest } from '@/lib/twilio/signature';
import { smsReplyTwiml } from '@/lib/voice/twiml';
import { checkRateLimit, releaseRateLimit } from '@/lib/rate-limit';
import { notificationEndpointAddressHash } from '@/lib/user-notification-endpoints';
import {
  applyNotificationAction,
  findSmsReplyTarget,
  parseSmsReply,
  remoteActionMessage,
} from '@/lib/notifications/remote-actions';

const HELP =
  'OpsKnight: reply 4 <code> to ack or 6 <code> to resolve, using the 6-digit code from the page.';
/** Wrong codes a number may send per hour before its replies are refused for the rest of the hour. */
const FAILED_CODE_LIMIT = 5;
const FAILED_CODE_WINDOW_MS = 60 * 60_000;

// Always 200: Twilio drops the TwiML (and the reply text) of any non-2xx response.
function reply(message: string) {
  return new NextResponse(smsReplyTwiml(message), {
    status: 200,
    headers: { 'content-type': 'text/xml; charset=utf-8' },
  });
}

/** Twilio messaging webhook ("A message comes in"): acknowledge or resolve by replying to a page. */
export async function POST(request: NextRequest) {
  try {
    const rawBody = await readIntegrationBody(request, 64 * 1024);
    const params = new URLSearchParams(rawBody);
    const config = await getSMSConfig();
    // The admin pastes this URL into Twilio by hand: accept it under the configured application URL
    // (what the setup page shows) or the deployment's base URL. Both are our own origins.
    const path = `${request.nextUrl.pathname}${request.nextUrl.search}`;
    const origins = [...new Set([await getAppUrl(), getBaseUrl()])];
    const signature = request.headers.get('x-twilio-signature') || '';
    if (
      !config.authToken ||
      !signature ||
      !origins.some(origin =>
        validateTwilioRequest(`${origin}${path}`, params, signature, config.authToken!)
      )
    )
      return jsonError('Invalid Twilio signature', 401);

    const from = params.get('From')?.trim();
    const messageSid = params.get('MessageSid')?.trim();
    if (!from || !messageSid) return jsonError('Bad request', 400);
    const parsed = parseSmsReply(params.get('Body') || '');
    if (!parsed?.code) return reply(HELP);

    // Every code attempt reserves a hit; only the ones that match a page are given back, so the
    // counter is failed codes per number per hour.
    const limitKey = `sms-reply:${notificationEndpointAddressHash('SMS', from)}`;
    const limit = await checkRateLimit(limitKey, FAILED_CODE_LIMIT, FAILED_CODE_WINDOW_MS);
    if (!limit.allowed)
      return reply('OpsKnight: too many wrong codes from this number. Please use the app.');
    const target = await findSmsReplyTarget(from, parsed.code);
    if (target.kind === 'AMBIGUOUS')
      return reply('OpsKnight: more than one page matches that code. Please use the app.');
    if (target.kind === 'NONE')
      return reply('OpsKnight: no recent page to this number matches that code.');
    await releaseRateLimit(limitKey, FAILED_CODE_WINDOW_MS, limit.resetAt);
    const result = await applyNotificationAction({
      notificationId: target.notificationId,
      userId: target.userId,
      action: parsed.action,
      via: 'SMS',
      replayKey: messageSid,
    });
    return reply(remoteActionMessage(parsed.action, result));
  } catch (error) {
    logger.error('sms.twilio_reply_failed', { error });
    return reply('OpsKnight could not process the reply. Please use the app.');
  }
}
