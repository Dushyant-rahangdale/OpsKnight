import { NextRequest, NextResponse } from 'next/server';
import { getBaseUrl } from '@/lib/env-validation';
import { getSMSConfig } from '@/lib/notification-providers';
import { readIntegrationBody } from '@/lib/integrations/request-security';
import { logger } from '@/lib/logger';
import { validateTwilioRequest } from '@/lib/twilio/signature';
import { smsReplyTwiml } from '@/lib/voice/twiml';
import {
  applyNotificationAction,
  findSmsReplyTarget,
  parseSmsReply,
  remoteActionMessage,
} from '@/lib/notifications/remote-actions';

const HELP = 'OpsKnight: reply 4 to acknowledge or 6 to resolve, optionally followed by the code from the page.';

function reply(message: string, status = 200) {
  return new NextResponse(smsReplyTwiml(message), {
    status,
    headers: { 'content-type': 'text/xml; charset=utf-8' },
  });
}

/** Twilio messaging webhook ("A message comes in"): acknowledge or resolve by replying to a page. */
export async function POST(request: NextRequest) {
  try {
    const rawBody = await readIntegrationBody(request, 64 * 1024);
    const params = new URLSearchParams(rawBody);
    const config = await getSMSConfig();
    const callbackUrl = `${getBaseUrl()}${request.nextUrl.pathname}${request.nextUrl.search}`;
    const signature = request.headers.get('x-twilio-signature') || '';
    if (
      !config.authToken ||
      !signature ||
      !validateTwilioRequest(callbackUrl, params, signature, config.authToken)
    )
      return NextResponse.json({ error: 'Invalid Twilio signature' }, { status: 401 });

    const from = params.get('From')?.trim();
    const messageSid = params.get('MessageSid')?.trim();
    if (!from || !messageSid) return NextResponse.json({ error: 'Bad request' }, { status: 400 });
    const parsed = parseSmsReply(params.get('Body') || '');
    if (!parsed) return reply(HELP);

    const target = await findSmsReplyTarget(from, parsed.code);
    if (target.kind === 'AMBIGUOUS')
      return reply(
        `OpsKnight: more than one page could match. Reply ${parsed.action === 'ACKNOWLEDGE' ? '4' : '6'} followed by the 4-digit code from the page, or use the app.`
      );
    if (target.kind === 'NONE')
      return reply(
        parsed.code
          ? 'OpsKnight: no recent page to this number matches that code.'
          : 'OpsKnight: no recent page to act on.'
      );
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
    return reply('OpsKnight could not process the reply. Please use the app.', 500);
  }
}
