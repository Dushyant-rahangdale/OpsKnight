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
    const result = await CONNECTOR_ADAPTERS.MCP.mcp!(ctx, { tool: 'get_kpis', arguments: {} });
    expect(result.text).toBe('p95 latency 3.1s (usual 0.4s)');
    await expect(
      CONNECTOR_ADAPTERS.MCP.mcp!(ctx, { tool: 'delete_everything', arguments: {} })
    ).rejects.toThrow();
  });
});
