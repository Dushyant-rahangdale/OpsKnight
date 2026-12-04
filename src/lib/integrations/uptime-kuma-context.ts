import { redactSecrets } from '@/lib/intelligence/ai/redact';

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
const text = (value: unknown, max = 500): string | null =>
  typeof value === 'string' && value.trim()
    ? redactSecrets(value.trim()).slice(0, max)
    : typeof value === 'number' && Number.isFinite(value)
      ? String(value)
      : null;
const number = (value: unknown): number | null =>
  value !== null &&
  value !== undefined &&
  value !== '' &&
  Number.isFinite(Number(value)) &&
  Number(value) >= 0
    ? Number(value)
    : null;
export type KumaFailure =
  'dns' | 'tls' | 'timeout' | 'connection' | 'http' | 'content' | 'heartbeat' | 'unknown';
export interface KumaContext {
  state: 'down' | 'up' | 'pending' | 'maintenance' | 'unknown';
  stateBasis: 'heartbeat' | 'status' | 'message' | 'unknown';
  monitorId: string | null;
  monitorName: string | null;
  monitorType: string | null;
  target: string | null;
  url: string | null;
  message: string | null;
  at: string | null;
  pingMs: number | null;
  httpStatus: number | null;
  failure: KumaFailure;
  service: string | null;
  environment: string | null;
  format: 'structured' | 'text';
  test: boolean;
}

/** Links are descriptive evidence only. Never fetch an alert-supplied target or retain its credentials. */
function safeTarget(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 2048) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    url.username = '';
    url.password = '';
    url.search = '';
    url.hash = '';
    return url.toString().slice(0, 500);
  } catch {
    return null;
  }
}

/** Kuma's default webhook prints heartbeat times in UTC without a zone. */
function time(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 64) return null;
  const trimmed = value.trim();
  if (
    // eslint-disable-next-line security/detect-unsafe-regex -- input is capped at 64 characters and every repeated digit group is bounded
    !/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:?\d{2})?$/.test(trimmed)
  )
    return null;
  const zoned = /(?:Z|[+-]\d{2}:?\d{2})$/.test(trimmed) ? trimmed : `${trimmed.replace(' ', 'T')}Z`;
  const at = Date.parse(zoned);
  return Number.isFinite(at) ? new Date(at).toISOString() : null;
}

const stateWord = (value: string | null): KumaContext['state'] => {
  switch (value?.toLowerCase()) {
    case '0':
    case 'down':
    case 'offline':
    case 'firing':
      return 'down';
    case '1':
    case 'up':
    case 'online':
    case 'resolved':
    case 'recovered':
      return 'up';
    case '2':
    case 'pending':
      return 'pending';
    case '3':
    case 'maintenance':
      return 'maintenance';
    default:
      return 'unknown';
  }
};

/** Default JSON and reduced custom webhook JSON share a deterministic, explicitly bounded interpretation. */
export function kumaContext(input: unknown): KumaContext {
  const data = record(input);
  const stored = record(data.kuma);
  const heartbeat = record(data.heartbeat);
  const monitor = record(data.monitor);
  const message = text(heartbeat.msg ?? data.msg ?? data.text ?? data.message, 1500);
  const sentence = message ? /^(.{1,128}) is (down|up)(?:[ :.!-]|$)/i.exec(message) : null;
  let state = stateWord(text(heartbeat.status, 40));
  let stateBasis: KumaContext['stateBasis'] = state === 'unknown' ? 'unknown' : 'heartbeat';
  if (state === 'unknown') {
    state = stateWord(text(data.status, 40));
    if (state !== 'unknown') stateBasis = 'status';
  }
  if (state === 'unknown' && message) {
    // Match Kuma's state marker, never substrings such as "upstream" or "backup".
    const marker = /\[[^A-Za-z\]]{0,8}(down|up|pending|maintenance)\]/i.exec(message)?.[1];
    state = stateWord(marker ?? sentence?.[2] ?? null);
    if (state !== 'unknown') stateBasis = 'message';
  }
  const firstBracket = message?.match(/^\[([^\]]{1,128})\]/)?.[1] ?? null;
  const monitorName =
    text(monitor.name, 128) ??
    (firstBracket && stateWord(firstBracket) === 'unknown' ? firstBracket : null) ??
    sentence?.[1] ??
    null;
  const textUrl = message?.match(/https?:\/\/[^\s<>"']{1,1800}/i)?.[0]?.replace(/[),.;]$/, '');
  const url = safeTarget(monitor.url ?? data.url ?? textUrl);
  const host = text(monitor.hostname, 255);
  const port = number(monitor.port);
  const target =
    url ??
    (host && /^[A-Za-z0-9._:[\]-]{1,255}$/.test(host)
      ? `${host}${port !== null && port <= 65535 ? `:${port}` : ''}`
      : null);
  const tags: Record<string, string> = {};
  for (const item of Array.isArray(monitor.tags) ? monitor.tags.slice(0, 30) : []) {
    const tag = record(item);
    const name = text(tag.name, 64);
    const value = text(tag.value, 128);
    if (name && value && /^(service|env|environment)$/i.test(name))
      tags[name.toLowerCase()] = value;
  }
  const http = message && /(?:status code|status|HTTP)[ :=]{1,8}([1-5]\d{2})\b/i.exec(message)?.[1];
  const failure: KumaFailure = /ENOTFOUND|EAI_AGAIN|DNS|name resolution/i.test(message ?? '')
    ? 'dns'
    : /certificate|CERT_|TLS|SSL|handshake/i.test(message ?? '')
      ? 'tls'
      : /timeout|timed out|ETIMEDOUT/i.test(message ?? '')
        ? 'timeout'
        : /ECONNREFUSED|ECONNRESET|unreachable|connection refused|socket hang up/i.test(
              message ?? ''
            )
          ? 'connection'
          : http
            ? 'http'
            : /keyword|json.query|content.*match/i.test(message ?? '')
              ? 'content'
              : monitor.type === 'push'
                ? 'heartbeat'
                : 'unknown';
  return {
    state,
    stateBasis,
    monitorId: text(monitor.id ?? heartbeat.monitorID ?? heartbeat.monitorid ?? data.monitorId, 64),
    monitorName,
    monitorType: text(monitor.type, 40),
    target,
    url,
    message,
    at: time(heartbeat.time ?? data.time ?? data.timestamp),
    pingMs: number(heartbeat.ping),
    httpStatus: http ? Number(http) : null,
    failure,
    service: text(data.service ?? monitor.service ?? tags.service ?? stored.service, 128),
    environment: text(
      data.environment ?? data.env ?? tags.env ?? tags.environment ?? stored.environment,
      128
    ),
    format:
      stored.format === 'text'
        ? 'text'
        : Object.keys(heartbeat).length || Object.keys(monitor).length
          ? 'structured'
          : 'text',
    test:
      !Object.keys(heartbeat).length &&
      !Object.keys(monitor).length &&
      /^(?:test|testing|this is a test)\b/i.test(
        (message ?? '').replace(/^\[uptime kuma\][ ]{0,8}/i, '')
      ),
  };
}

export function kumaNextChecks(failure: KumaFailure): string[] {
  switch (failure) {
    case 'dns':
      return [
        'Verify DNS resolution from the Kuma checker and compare the expected record.',
        'Use bound DNS/network telemetry to verify whether the application itself is affected.',
      ];
    case 'tls':
      return [
        'Check the certificate chain, expiry, hostname and checker clock.',
        'Compare the bound ingress/proxy evidence before attributing this to application code.',
      ];
    case 'timeout':
      return [
        'Compare check latency with bound request latency and upstream dependency traces.',
        'Verify whether the timeout is local to the checker, network path, or service.',
      ];
    case 'connection':
      return [
        'Check the target listener, port and network path from the Kuma checker.',
        'Inspect the bound workload readiness and restart reasons.',
      ];
    case 'http':
      return [
        'Inspect application or ingress errors for the reported HTTP status in the same window.',
        'Verify the actual deployed revision and a representative failing operation.',
      ];
    case 'content':
      return [
        'Verify the configured keyword or JSON assertion and compare the returned page.',
        'A successful HTTP response with an assertion failure does not establish service downtime.',
      ];
    case 'heartbeat':
      return [
        'Check the heartbeat publisher, its schedule, and its network path to Kuma.',
        'A missed push heartbeat does not establish that the monitored application is down.',
      ];
    default:
      return [
        'Verify the monitor target, check type and failure message.',
        'Read the service’s verified telemetry bindings before assigning an application cause.',
      ];
  }
}
