import { describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { POST } from '@/app/api/integrations/cloudwatch/route';
import { processIntegrationEvent } from '@/lib/events';

vi.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: {
    integration: {
      findUnique: vi.fn().mockResolvedValue({
        id: 'int_1',
        enabled: true,
        serviceId: 'svc_1',
        snsTopicArn: 'arn:aws:sns:us-east-1:123456789012:alarms',
      }),
    },
  },
}));
vi.mock('@/lib/events', () => ({ processIntegrationEvent: vi.fn() }));
vi.mock('@/lib/integrations/handler', () => ({
  withIntegrationMiddleware: (_req: unknown, _type: unknown, fn: () => unknown) => fn(),
}));
vi.mock('@/lib/integrations/aws-sns-verification', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/integrations/aws-sns-verification')>()),
  verifySnsMessage: vi.fn().mockResolvedValue(undefined),
}));

describe('CloudWatch SNS UnsubscribeConfirmation', () => {
  it('acknowledges a verified unsubscribe notice instead of returning 400', async () => {
    const body = {
      Type: 'UnsubscribeConfirmation',
      Message: 'You have chosen to deactivate subscription',
      MessageId: 'm-1',
      TopicArn: 'arn:aws:sns:us-east-1:123456789012:alarms',
      Timestamp: new Date().toISOString(),
      SignatureVersion: '1',
      Signature: 'sig',
      SigningCertURL: 'https://sns.us-east-1.amazonaws.com/SimpleNotificationService-abc.pem',
      SubscribeURL: 'https://sns.us-east-1.amazonaws.com/?Action=ConfirmSubscription',
      Token: 't',
    };
    const req = new NextRequest('https://x.test/api/integrations/cloudwatch?integrationId=int_1', {
      method: 'POST',
      body: JSON.stringify(body),
    });
    const res = await POST(req);
    expect(res.status).toBe(200);
    expect(processIntegrationEvent).not.toHaveBeenCalled();
  });
});
