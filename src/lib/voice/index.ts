import prisma from '@/lib/prisma';
import { formatToE164 } from '@/lib/sms';
import { buildIncidentVoiceMessage } from './message';
import { sendVoiceCall } from './twilio';
import type { VoiceCallResult } from './types';

export async function sendIncidentVoice(
  userId: string,
  incidentId: string,
  notificationId: string,
  durableMessage: string,
  escalationGeneration?: number,
  deliveryAttemptId?: string
): Promise<VoiceCallResult> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { phoneNumber: true },
  });
  if (!user?.phoneNumber) {
    return { success: false, retryable: false, error: 'User has no phone number' };
  }
  // Same normalisation as SMS, so '+1 555-123-4567' dials instead of failing at Twilio.
  const to = formatToE164(user.phoneNumber);
  if (!to) {
    return { success: false, retryable: false, error: 'User phone number is not valid E.164' };
  }
  // Load config once and pass it through to sendVoiceCall to avoid TOCTOU.
  const config = await import('@/lib/notification-providers').then(module =>
    module.getVoiceConfig()
  );
  if (!config.fromNumber) {
    return {
      success: false,
      retryable: false,
      error: 'Twilio Voice From number is not configured',
    };
  }
  return sendVoiceCall(
    {
      to,
      from: config.fromNumber,
      message: buildIncidentVoiceMessage(durableMessage),
      notificationId,
      deliveryAttemptId,
      incidentId,
      userId,
      escalationGeneration,
      requireAck: true,
    },
    config
  );
}

export async function sendTestVoice(
  to: string,
  notificationId: string,
  message: string,
  deliveryAttemptId?: string
): Promise<VoiceCallResult> {
  const config = await import('@/lib/notification-providers').then(module =>
    module.getVoiceConfig()
  );
  if (!config.fromNumber) {
    return {
      success: false,
      retryable: false,
      error: 'Twilio Voice From number is not configured',
    };
  }
  return sendVoiceCall(
    { to, from: config.fromNumber, message, notificationId, deliveryAttemptId, requireAck: false },
    config
  );
}
