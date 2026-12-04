import { describe, expect, it } from 'vitest';
import { UptimeKumaSchema } from '@/lib/integrations/schemas';
import { kumaContext, kumaNextChecks } from '@/lib/integrations/uptime-kuma-context';
import { parseUptimeKumaPayload, transformUptimeKumaToEvent } from '@/lib/integrations/uptime-kuma';
import { uptimeSection } from '@/lib/intelligence/auto-investigation/evidence';
import { alertContext } from '@/lib/intelligence/auto-investigation/alert-context';
import { extractVariable } from '@/lib/intelligence/auto-investigation/facts';
const full = {
  heartbeat: {
    monitorID: 42,
    status: 0,
    time: '2026-12-04 06:00:00.123',
    ping: 48000,
    msg: 'timeout of 48000ms exceeded',
  },
  monitor: {
    id: 42,
    name: 'Checkout public health (production)',
    type: 'http',
    url: 'https://user:password@checkout.example.com/health?token=secret#private',
    tags: [
      { name: 'service', value: 'checkout-api' },
      { name: 'env', value: 'prod' },
    ],
    headers: { authorization: 'Bearer private' },
    password: 'private',
  },
  msg: '[Checkout public health (production)] [🔴 Down] timeout of 48000ms exceeded',
};
describe('Uptime Kuma incident context', () => {
  it('preserves the useful default JSON fields through validation and normalization', () => {
    const parsed = UptimeKumaSchema.parse(full);
    expect(parsed.heartbeat).toMatchObject({ time: full.heartbeat.time, ping: 48000 });
    expect(parsed.monitor).toMatchObject({ type: 'http', tags: full.monitor.tags });
    expect(parsed.monitor).not.toHaveProperty('password');
    expect(parsed.monitor).not.toHaveProperty('headers');
    const event = transformUptimeKumaToEvent(parsed)!;
    expect(event.event_action).toBe('trigger');
    expect(event.payload.custom_details).toMatchObject({
      kuma: {
        monitorId: '42',
        service: 'checkout-api',
        environment: 'prod',
        at: '2026-12-04T06:00:00.123Z',
        pingMs: 48000,
      },
    });
    expect(event.payload.custom_details).toHaveProperty(
      'monitor.url',
      'https://checkout.example.com/health'
    );
    expect(JSON.stringify(event.payload.custom_details)).not.toContain('password');
    expect(JSON.stringify(event.payload.custom_details)).not.toContain('token=secret');
  });
  it('shows the checker observation, single-heartbeat units, gaps and focused follow-ups', () => {
    const event = transformUptimeKumaToEvent(UptimeKumaSchema.parse(full))!;
    const section = uptimeSection(event.payload)!;
    expect(section).toMatchObject({
      status: 'ok',
      signal: 'uptime',
      dataClass: 'PERSONAL',
      link: 'https://checkout.example.com/health',
      identity: { service: 'checkout-api', environment: 'prod' },
    });
    expect(section.summary).toContain('48000 ms; one heartbeat, not a latency percentile');
    expect(section.summary).toContain('not a verified application root cause');
    expect(section.summary).toContain('upstream dependency traces');
    expect(alertContext({ payload: event.payload }).lines.join('\n')).toContain(
      'Heartbeat time: 2026-12-04T06:00:00.123Z'
    );
  });
  it('extracts explicit service, environment and monitor identity without flattened labels', () => {
    const event = transformUptimeKumaToEvent(UptimeKumaSchema.parse(full))!;
    const alert = { labels: {}, details: event.payload.custom_details };
    expect(extractVariable('service', alert, 'UPTIME_KUMA', [])).toBe('checkout-api');
    expect(extractVariable('env', alert, 'UPTIME_KUMA', [])).toBe('prod');
    expect(extractVariable('entity', alert, 'UPTIME_KUMA', [])).toBe('42');
  });
  it('supports reduced custom text while reporting what it cannot reconstruct', () => {
    const raw = '[Payments API] [🔴 Down] Request failed with status code 503';
    const event = transformUptimeKumaToEvent(UptimeKumaSchema.parse(parseUptimeKumaPayload(raw)))!;
    expect(event.event_action).toBe('trigger');
    expect(event.dedup_key).toBe('uptime-kuma-payments-api');
    const section = uptimeSection(event.payload)!;
    expect(section.summary).toContain('Reported HTTP status: 503');
    expect(section.summary).toContain('Reduced custom notification');
    expect(section.summary).toContain(
      'Not supplied: monitor ID, target, check type, heartbeat time, environment, telemetry service mapping'
    );
    expect(section.scopeVerified).toBe(false);
  });
  it('matches a text-only recovery to its outage using the same monitor name', () => {
    const down = transformUptimeKumaToEvent({ text: '[API] [Down] timeout' })!;
    const up = transformUptimeKumaToEvent({ text: '[API] [Up] 200 OK' })!;
    expect(up.event_action).toBe('resolve');
    expect(up.dedup_key).toBe(down.dedup_key);
  });
  it('prefers the structured heartbeat over contradictory text', () => {
    expect(
      transformUptimeKumaToEvent({
        heartbeat: { status: '0' },
        monitor: { id: 7 },
        msg: '[API] [Up]',
      })?.event_action
    ).toBe('trigger');
  });
  it.each([2, '2', 3, 'maintenance', 'pending'])('does not page for state %s', status => {
    expect(
      transformUptimeKumaToEvent({ heartbeat: { status }, monitor: { id: 7, name: 'API' } })
    ).toBeNull();
  });
  it.each(['Testing', '[Uptime Kuma] Test notification', 'this is a test notification'])(
    'does not page for test %s',
    text => {
      expect(transformUptimeKumaToEvent({ text })).toBeNull();
    }
  );
  it('does not resolve because the message contains upstream or backup', () => {
    expect(
      transformUptimeKumaToEvent({
        status: 'upstream timeout',
        monitor: { id: 7 },
        msg: 'upstream timeout',
      })?.event_action
    ).toBe('trigger');
    expect(kumaContext({ text: 'backup completed' }).state).toBe('unknown');
  });
  it('does not invent an outage from an unrecognizable message or a bare monitor name', () => {
    expect(transformUptimeKumaToEvent({ text: 'notification received' })).toBeNull();
    expect(transformUptimeKumaToEvent({ monitor: { name: 'API' } })).toBeNull();
    expect(uptimeSection({ custom_details: { monitor: {} } })?.status).toBe('empty');
  });
  it.each([
    ['getaddrinfo ENOTFOUND api.example.com', 'dns'],
    ['certificate has expired', 'tls'],
    ['connect ECONNREFUSED 127.0.0.1:443', 'connection'],
    ['Request failed with status code 502', 'http'],
    ['keyword is not found', 'content'],
  ])(
    'classifies the reported check failure %s without declaring an application cause',
    (msg, expected) => {
      const context = kumaContext({ heartbeat: { status: 0, msg }, monitor: { name: 'API' } });
      expect(context.failure).toBe(expected);
      expect(kumaNextChecks(context.failure)).not.toHaveLength(0);
    }
  );
  it('treats a missed push heartbeat as a publisher check, not proof of app downtime', () => {
    const context = kumaContext({
      heartbeat: { status: 0 },
      monitor: { name: 'Scheduled backup', type: 'push' },
    });
    expect(context.failure).toBe('heartbeat');
    expect(kumaNextChecks(context.failure).join()).toContain('does not establish');
  });
  it('retains TCP target and tags while rejecting unsafe link protocols and invalid times', () => {
    expect(
      kumaContext({
        monitor: { id: 9, type: 'port', hostname: 'db.internal', port: 5432 },
        heartbeat: { status: 0, time: 'not a date', ping: null },
      })
    ).toMatchObject({ target: 'db.internal:5432', at: null, pingMs: null });
    expect(kumaContext({ monitor: { url: 'javascript:alert(1)' } }).url).toBeNull();
  });
  it('reads a literal name-is-down message and a supplied target without inferring an environment', () => {
    const event = transformUptimeKumaToEvent(
      parseUptimeKumaPayload(
        'Checkout is down: timeout at https://checkout.example.com/health?token=private'
      )
    )!;
    expect(event.event_action).toBe('trigger');
    const context = kumaContext(event.payload.custom_details);
    expect(context).toMatchObject({
      monitorName: 'Checkout',
      url: 'https://checkout.example.com/health',
      environment: null,
    });
  });
});
