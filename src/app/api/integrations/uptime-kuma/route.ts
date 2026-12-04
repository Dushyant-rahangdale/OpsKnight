import { createIntegrationRoute } from '@/lib/integrations/route-helpers';
import {
  transformUptimeKumaToEvent,
  parseUptimeKumaPayload,
  UptimeKumaEvent,
} from '@/lib/integrations/uptime-kuma';

export const POST = createIntegrationRoute<UptimeKumaEvent>(
  'UPTIME_KUMA',
  transformUptimeKumaToEvent,
  { signatureProvider: 'generic', parsePayload: parseUptimeKumaPayload }
);
