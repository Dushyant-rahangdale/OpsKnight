import { kumaContext } from './uptime-kuma-context';
import { normalizeSeverity, firstString } from './normalization';

export type UptimeKumaEvent = import('./schemas').UptimeKumaEvent;

export function transformUptimeKumaToEvent(data: UptimeKumaEvent): {
  event_action: 'trigger' | 'resolve';
  dedup_key: string;
  payload: {
    summary: string;
    source: string;
    severity: 'critical' | 'error' | 'warning' | 'info';
    custom_details: Record<string, unknown>;
  };
} | null {
  const context = kumaContext(data);
  // A test, pending check or maintenance transition does not report an outage or recovery.
  if (context.test || context.state === 'pending' || context.state === 'maintenance') return null;
  if (
    context.state === 'unknown' &&
    (context.failure === 'unknown' ||
      (!context.monitorId && !context.monitorName && !context.target))
  )
    return null;
  const summary = context.monitorName ?? context.message ?? 'Uptime Kuma Alert';
  const action = context.state === 'up' ? 'resolve' : 'trigger';
  const severity =
    action === 'resolve' ? normalizeSeverity('info', 'info') : normalizeSeverity('critical');
  // Use monitor ID or create stable key from monitor name (avoids Date.now() which defeats dedup)
  const dedupKey =
    firstString(data.heartbeat?.monitorID, data.monitor?.id, context.monitorId) ||
    `uptime-kuma-${(context.monitorName || context.target || 'unknown').replace(/\s+/g, '-').toLowerCase().slice(0, 100)}`;

  return {
    event_action: action,
    dedup_key: String(dedupKey),
    payload: {
      summary,
      source: 'Uptime Kuma',
      severity,
      custom_details: {
        heartbeat: {
          status: context.state === 'down' ? 0 : context.state === 'up' ? 1 : null,
          monitorID: context.monitorId,
          msg: context.message,
          time: context.at,
          ping: context.pingMs,
        },
        monitor: {
          id: context.monitorId,
          name: context.monitorName,
          type: context.monitorType,
          url: context.url,
          hostname: context.url ? null : context.target,
        },
        kuma: context,
        raw: { status: context.state, msg: context.message },
      },
    },
  };
}

/** Custom notifications may send JSON, a JSON string, or a reduced plain-text message. Schema validation follows. */
export function parseUptimeKumaPayload(body: string): UptimeKumaEvent {
  try {
    const value: unknown = JSON.parse(body);
    if (typeof value === 'string') return { text: value };
    if (value && typeof value === 'object' && !Array.isArray(value))
      return value as UptimeKumaEvent;
    return {};
  } catch {
    return { text: body };
  }
}
