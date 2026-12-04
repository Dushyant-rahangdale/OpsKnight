import { describe, expect, it, beforeEach } from 'vitest';
import fixtures from '../fixtures/auto-investigation/vendor-responses.json';
import {
  CONNECTOR_ADAPTERS,
  type AdapterContext,
  type ResolvedConnection,
} from '@/lib/intelligence/connectors/adapters';
import { clearAzureTokens } from '@/lib/intelligence/connectors/adapters/azure-monitor';
import { readRpc, mcpAllowlist } from '@/lib/intelligence/connectors/adapters/mcp';
import type { ConnectorFetch } from '@/lib/intelligence/connectors/http';
import type { ObservabilityKind } from '@/lib/intelligence/connectors/contract';

/**
 * Recorded vendor answers replayed through the adapters the evidence pack uses: the shapes the evidence and the
 * summary depend on stay right as adapters change (an offline eval of the deterministic tier).
 */
const WINDOW = { start: new Date('2026-12-01T09:30:00Z'), end: new Date('2026-12-01T10:05:00Z') };

function context(
  kind: ObservabilityKind,
  answer: (url: URL) => unknown,
  over: Partial<ResolvedConnection> = {}
): AdapterContext & { urls: URL[] } {
  const urls: URL[] = [];
  const fetch: ConnectorFetch = async input => {
    const url = new URL(input);
    urls.push(url);
    const body = answer(url);
    return typeof body === 'string'
      ? new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } })
      : new Response(JSON.stringify(body), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
  };
  return {
    urls,
    fetch,
    connection: {
      id: `c-${kind}`,
      name: kind,
      kind,
      baseUrl: 'https://vendor.example.com',
      region: 'eu-west-1',
      org: 'acme',
      project: null,
      allowPrivateNetwork: false,
      timeoutMs: 2_000,
      credential: { secret: 'secret', secondary: 'id' },
      ...over,
    },
  };
}

describe('recorded vendor fixtures', () => {
  beforeEach(() => clearAzureTokens());

  it('Datadog catalog lists services for binding suggestions', async () => {
    const ctx = context('DATADOG', () => fixtures.datadogServices);
    expect(await CONNECTOR_ADAPTERS.DATADOG.services!(ctx)).toEqual(['checkout', 'payments']);
    expect(ctx.urls[0].pathname).toBe('/api/v2/services/definitions');
  });

  it('Prometheus raw series keep the timestamps the onset comparison needs', async () => {
    const ctx = context('PROMETHEUS', () => fixtures.prometheusRange);
    const series = await CONNECTOR_ADAPTERS.PROMETHEUS.series!(ctx, {
      query: 'sum(rate(http_requests_total[5m]))',
      window: WINDOW,
    });
    expect(series[0].points.at(-1)).toEqual([1764584400000, 10]);
  });

  it('Sentry releases in the window become a changes section', async () => {
    const ctx = context('SENTRY', () => fixtures.sentryReleases);
    const result = await CONNECTOR_ADAPTERS.SENTRY.releases!(ctx, { window: WINDOW });
    expect(result.releases).toEqual([
      { version: '42.0.0', at: '2026-12-01T09:50:00Z', newIssues: 3 },
    ]);
  });

  it('Elastic APM spans become trace trees with failures counted', async () => {
    const ctx = context('ELASTIC', () => fixtures.elasticApm);
    const traces = await CONNECTOR_ADAPTERS.ELASTIC.traces!(ctx, {
      query: 'service.name:"checkout"',
      window: WINDOW,
    });
    expect(ctx.urls[0].pathname).toBe('/traces-apm*,apm-*/_search');
    expect(traces.traces[0]).toMatchObject({ rootService: 'checkout', errorCount: 2 });
  });
  it('requests Elastic trace identity fields in the source projection', async () => {
    const ctx = context('ELASTIC', () => ({}));
    let body: Record<string, unknown> = {};
    ctx.fetch = async (_url, init) => {
      body = JSON.parse(String(init?.body));
      return Response.json({ hits: { hits: [] } });
    };
    await CONNECTOR_ADAPTERS.ELASTIC.traces!(ctx, { traceId: 'a'.repeat(32), window: WINDOW });
    expect(body._source).toEqual(
      expect.arrayContaining(['service.environment', 'service.version', 'kubernetes.pod.name'])
    );
  });

  it('X-Ray trace summaries are read with a signed request in the connection region', async () => {
    const ctx = context('CLOUDWATCH', () => fixtures.xrayTraceSummaries, {
      baseUrl: 'https://monitoring.eu-west-1.amazonaws.com',
    });
    const traces = await CONNECTOR_ADAPTERS.CLOUDWATCH.traces!(ctx, {
      query: 'service("checkout") { fault = true }',
      window: WINDOW,
    });
    expect(ctx.urls[0].host).toBe('xray.eu-west-1.amazonaws.com');
    expect(traces.traces[0]).toMatchObject({ rootService: 'checkout', errorCount: 1 });
  });

  it('Azure resource metrics come from ARM with their own token', async () => {
    const ctx = context(
      'AZURE_MONITOR',
      url =>
        url.hostname === 'login.microsoftonline.com'
          ? { access_token: 'arm', expires_in: 3600 }
          : fixtures.azureMetrics,
      {
        baseUrl: 'https://api.loganalytics.io',
        org: '11111111-2222-3333-4444-555555555555',
        project: '66666666-7777-8888-9999-000000000000',
      }
    );
    const series = await CONNECTOR_ADAPTERS.AZURE_MONITOR.series!(ctx, {
      query:
        'resource=/subscriptions/11111111-2222-3333-4444-555555555555/resourceGroups/shop/providers/Microsoft.Web/sites/checkout metric=Http5xx',
      window: WINDOW,
    });
    expect(ctx.urls.some(url => url.hostname === 'management.azure.com')).toBe(true);
    expect(series[0].points).toHaveLength(2);
  });

  it('an MCP tool answer streamed as SSE is read, and only allowlisted tools are callable', async () => {
    expect(readRpc(fixtures.mcpToolCall, 'text/event-stream')).toMatchObject({ id: 2 });
    expect(mcpAllowlist('search_logs, get_kpis ,bad name')).toEqual(['search_logs', 'get_kpis']);
    const ctx = context('MCP', () => fixtures.mcpToolCall, {
      project: 'get_kpis',
      baseUrl: 'https://mcp.example.com/mcp',
    });
    ctx.fetch = async (_url, init) => {
      const message = JSON.parse(String(init?.body ?? '{}')) as { method?: string };
      return message.method === 'tools/list'
        ? Response.json({
            jsonrpc: '2.0',
            id: 2,
            result: {
              tools: [
                { name: 'get_kpis', inputSchema: { type: 'object', additionalProperties: false } },
              ],
            },
          })
        : new Response(fixtures.mcpToolCall, { headers: { 'content-type': 'text/event-stream' } });
    };
    const result = await CONNECTOR_ADAPTERS.MCP.mcp!(ctx, { tool: 'get_kpis', arguments: {} });
    expect(result.text).toBe('p95 latency 3.1s (usual 0.4s)');
    await expect(
      CONNECTOR_ADAPTERS.MCP.mcp!(ctx, { tool: 'delete_everything', arguments: {} })
    ).rejects.toThrow();
  });
  it('Datadog indexed-span aggregates keep p95 units and measured error counts', async () => {
    let call = 0;
    const ctx = context('DATADOG', () => ({
      data: [{ attributes: { compute: call++ === 0 ? { c0: 1000, c1: 8000000 } : { c0: 10 } } }],
    }));
    const result = await CONNECTOR_ADAPTERS.DATADOG.apm!(ctx, {
      view: 'kpis',
      service: 'checkout',
      environment: 'prod',
      window: WINDOW,
    });
    expect(result.summary).toMatchObject({ spans: 1000, errors: 10, error_pct: 1, p95_ms: 8 });
    expect(result.coverage).toContain('Indexed-span');
    expect(ctx.urls.every(url => url.pathname === '/api/v2/spans/analytics/aggregate')).toBe(true);
  });

  it('Elastic transaction aggregates stay inside the configured index, environment and time', async () => {
    const ctx = context('ELASTIC', () => ({}), { project: 'traces-prod-*' });
    let body: Record<string, unknown> = {};
    let target: URL | undefined;
    ctx.fetch = async (url, init) => {
      target = new URL(url);
      body = JSON.parse(String(init?.body));
      return Response.json({
        hits: { total: { value: 1000 } },
        aggregations: {
          failures: { doc_count: 10 },
          latency: { values: { '95.0': 400000 } },
          operations: { buckets: [{ key: 'POST /pay', doc_count: 1000 }] },
          versions: { buckets: [{ key: '42', doc_count: 1000 }] },
        },
      });
    };
    const result = await CONNECTOR_ADAPTERS.ELASTIC.apm!(ctx, {
      view: 'kpis',
      service: 'checkout',
      environment: 'prod',
      window: WINDOW,
    });
    expect(target?.pathname).toBe('/traces-prod-*/_search');
    expect(JSON.stringify(body)).toContain('"service.environment":"prod"');
    expect(JSON.stringify(body)).toContain(WINDOW.start.toISOString());
    expect(result.summary).toMatchObject({
      transactions: 1000,
      errors: 10,
      error_pct: 1,
      p95_ms: 400,
    });
    expect(result.operations).toEqual([{ key: 'POST /pay', doc_count: 1000 }]);
  });

  it('New Relic retrieves an exact trace and converts duration seconds to ms', async () => {
    const traceId = 'a'.repeat(32);
    const ctx = context(
      'NEW_RELIC',
      () => ({
        data: {
          actor: {
            account: {
              nrql: {
                results: [
                  {
                    'trace.id': traceId,
                    guid: 'span',
                    appName: 'checkout',
                    name: 'charge',
                    timestamp: WINDOW.start.getTime(),
                    duration: 0.05,
                    'error.class': 'TimeoutError',
                  },
                ],
              },
            },
          },
        },
      }),
      { org: '123' }
    );
    const result = await CONNECTOR_ADAPTERS.NEW_RELIC.traces!(ctx, { traceId, window: WINDOW });
    expect(result.traces[0]).toMatchObject({ traceId, durationMs: 50, errorCount: 1 });
  });

  it('Prometheus returns only valid exemplar trace IDs from the incident window', async () => {
    const ctx = context('PROMETHEUS', () => ({
      status: 'success',
      data: [
        {
          exemplars: [
            { labels: { trace_id: 'a'.repeat(32) }, timestamp: WINDOW.start.getTime() / 1000 },
            { labels: { trace_id: '../invalid' }, timestamp: WINDOW.start.getTime() / 1000 },
            { labels: { trace_id: 'b'.repeat(32) }, timestamp: 1 },
          ],
        },
      ],
    }));
    expect(
      await CONNECTOR_ADAPTERS.PROMETHEUS.exemplars!(ctx, {
        query: 'http_requests_total',
        window: WINDOW,
      })
    ).toEqual([{ traceId: 'a'.repeat(32), at: WINDOW.start.getTime() }]);
    expect(ctx.urls[0].pathname).toBe('/api/v1/query_exemplars');
  });

  it('Sentry exact event retains its release without borrowing issue-wide counts', async () => {
    const eventId = 'a'.repeat(32);
    const ctx = context(
      'SENTRY',
      url =>
        url.pathname.endsWith(`/events/${eventId}/`)
          ? {
              dateCreated: WINDOW.start.toISOString(),
              tags: [{ key: 'environment', value: 'prod' }],
              release: { version: '42' },
            }
          : {
              id: '1',
              title: 'Timeout',
              project: { slug: 'checkout' },
              filtered: { count: 2 },
              count: 10000,
            },
      { project: 'checkout' }
    );
    const result = await CONNECTOR_ADAPTERS.SENTRY.errors!(ctx, {
      issueId: '1',
      eventId,
      environment: 'prod',
      window: WINDOW,
    });
    expect(result.issues[0]).toMatchObject({ events: 2, lifetimeEvents: 10000 });
    expect(result.event).toMatchObject({ id: eventId, environment: 'prod', release: '42' });
    expect(ctx.urls[0].pathname).toBe('/api/0/organizations/acme/issues/1/');
  });
});
