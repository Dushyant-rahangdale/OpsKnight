import { beforeEach, describe, expect, it } from 'vitest';
import { azureCloud, clearAzureTokens } from '@/lib/intelligence/connectors/adapters/azure-monitor';
import { withWindow } from '@/lib/intelligence/connectors/adapters/newrelic';
import { ConnectorError, type ConnectorFetch } from '@/lib/intelligence/connectors/http';
import { observabilityConnectionInputSchema } from '@/lib/intelligence/connectors/contract';
import {
  CONNECTOR_ADAPTERS,
  type AdapterContext,
  type ResolvedConnection,
} from '@/lib/intelligence/connectors/adapters';

interface Call {
  url: URL;
  init: RequestInit;
}
function fakeFetch(respond: (call: Call) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const fetch: ConnectorFetch = async (input, init = {}) => {
    const call = { url: new URL(input), init };
    calls.push(call);
    return respond(call);
  };
  return { fetch, calls };
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const body = (call: Call) => JSON.parse(String(call.init.body));

const WINDOW = { start: new Date('2026-12-01T09:00:00Z'), end: new Date('2026-12-01T10:00:00Z') };
const TENANT = '11111111-2222-3333-4444-555555555555';
const WORKSPACE = '66666666-7777-8888-9999-000000000000';

function context(kind: 'NEW_RELIC' | 'AZURE_MONITOR', fetch: ConnectorFetch): AdapterContext {
  const connection: ResolvedConnection = {
    id: `c-${kind}`,
    name: kind,
    kind,
    baseUrl: kind === 'NEW_RELIC' ? 'https://api.newrelic.com' : 'https://api.loganalytics.io',
    region: null,
    org: kind === 'NEW_RELIC' ? '1234567' : TENANT,
    project: kind === 'AZURE_MONITOR' ? WORKSPACE : null,
    allowPrivateNetwork: false,
    timeoutMs: 1_000,
    credential:
      kind === 'NEW_RELIC'
        ? { secret: 'NRAK-test' }
        : { secret: 'client-secret', secondary: 'client-id' },
  };
  return { connection, fetch };
}

describe('New Relic adapter', () => {
  const adapter = CONNECTOR_ADAPTERS.NEW_RELIC;

  it('adds the window unless the query names one', () => {
    expect(withWindow('SELECT count(*) FROM Transaction TIMESERIES;', WINDOW)).toBe(
      `SELECT count(*) FROM Transaction TIMESERIES SINCE ${WINDOW.start.getTime()} UNTIL ${WINDOW.end.getTime()}`
    );
    expect(withWindow('SELECT count(*) FROM Log SINCE 1 hour ago', WINDOW)).toBe(
      'SELECT count(*) FROM Log SINCE 1 hour ago'
    );
  });

  it('runs NRQL through NerdGraph with the user key and turns TIMESERIES rows into series', async () => {
    const { fetch, calls } = fakeFetch(() =>
      json({
        data: {
          actor: {
            account: {
              nrql: {
                results: [
                  {
                    beginTimeSeconds: 1_700_000_000,
                    endTimeSeconds: 1_700_000_060,
                    'average.duration': 0.2,
                  },
                  {
                    beginTimeSeconds: 1_700_000_060,
                    endTimeSeconds: 1_700_000_120,
                    'average.duration': 0.6,
                  },
                ],
              },
            },
          },
        },
      })
    );
    const summary = await adapter.metrics!(context('NEW_RELIC', fetch), {
      query: "SELECT average(duration) FROM Transaction WHERE appName = 'checkout' TIMESERIES",
      window: WINDOW,
    });
    expect(calls[0].url.pathname).toBe('/graphql');
    expect(calls[0].init.method).toBe('POST');
    expect(new Headers(calls[0].init.headers as Record<string, string>).get('api-key')).toBe(
      'NRAK-test'
    );
    expect(body(calls[0]).variables).toMatchObject({ account: 1234567 });
    expect(body(calls[0]).variables.nrql).toContain(`SINCE ${WINDOW.start.getTime()}`);
    expect(summary.series[0]).toMatchObject({ points: 2, max: 0.6 });
  });

  it('reports NerdGraph query errors as connector errors, not data', async () => {
    const { fetch } = fakeFetch(() => json({ errors: [{ message: 'NRQL syntax error' }] }));
    const error = await adapter.logs!(context('NEW_RELIC', fetch), {
      query: 'SELECT message FROM Log',
      window: WINDOW,
      limit: 10,
    }).catch(e => e);
    expect(error).toBeInstanceOf(ConnectorError);
    expect(error.message).toContain('NRQL syntax error');
  });

  it('requires a numeric account id', () => {
    const result = observabilityConnectionInputSchema.safeParse({
      name: 'nr',
      kind: 'NEW_RELIC',
      org: 'acme',
      secret: 'NRAK-x',
    });
    expect(result.success).toBe(false);
  });
});

describe('Azure Monitor adapter', () => {
  const adapter = CONNECTOR_ADAPTERS.AZURE_MONITOR;
  beforeEach(() => clearAzureTokens());

  const respond = (call: Call) =>
    call.url.hostname === 'login.microsoftonline.com'
      ? json({ access_token: 'azure-token', expires_in: 3600 })
      : json({
          tables: [
            {
              columns: [
                { name: 'TimeGenerated', type: 'datetime' },
                { name: 'requests', type: 'long' },
                { name: 'failed', type: 'long' },
                { name: 'Message', type: 'string' },
              ],
              rows: [
                ['2026-12-01T09:00:00Z', 100, 2, 'ok'],
                ['2026-12-01T09:05:00Z', 120, 30, 'Timeout calling payments'],
              ],
            },
          ],
        });

  it('exchanges client credentials once, then queries the workspace over the window', async () => {
    const { fetch, calls } = fakeFetch(respond);
    const ctx = context('AZURE_MONITOR', fetch);
    const metrics = await adapter.metrics!(ctx, {
      query: 'AppRequests | summarize requests = count() by bin(TimeGenerated, 5m)',
      window: WINDOW,
    });
    await adapter.logs!(ctx, { query: 'AppTraces', window: WINDOW, limit: 5 });
    const token = calls.filter(call => call.url.hostname === 'login.microsoftonline.com');
    expect(token).toHaveLength(1);
    expect(token[0].url.pathname).toBe(`/${TENANT}/oauth2/v2.0/token`);
    expect(String(token[0].init.body)).toContain(
      'scope=https%3A%2F%2Fapi.loganalytics.io%2F.default'
    );
    const query = calls.find(call => call.url.hostname === 'api.loganalytics.io')!;
    expect(query.url.pathname).toBe(`/v1/workspaces/${WORKSPACE}/query`);
    expect(new Headers(query.init.headers as Record<string, string>).get('authorization')).toBe(
      'Bearer azure-token'
    );
    expect(body(query).timespan).toBe(`${WINDOW.start.toISOString()}/${WINDOW.end.toISOString()}`);
    expect(metrics.series.map(series => series.labels.column).sort()).toEqual([
      'failed',
      'requests',
    ]);
    const logs = calls.at(-1)!;
    // Newest rows first, not an arbitrary `take`.
    expect(body(logs).query).toBe('AppTraces | order by TimeGenerated desc | take 5');
  });

  it('signs in to the sovereign cloud of the saved address', () => {
    expect(azureCloud('https://api.loganalytics.us')).toEqual({
      identity: 'https://login.microsoftonline.us',
      scope: 'https://api.loganalytics.us/.default',
    });
    expect(azureCloud('https://api.loganalytics.azure.cn').identity).toBe(
      'https://login.chinacloudapi.cn'
    );
    expect(azureCloud('https://api.loganalytics.io').identity).toBe(
      'https://login.microsoftonline.com'
    );
  });

  it('requires the tenant and workspace ids as GUIDs', () => {
    const result = observabilityConnectionInputSchema.safeParse({
      name: 'az',
      kind: 'AZURE_MONITOR',
      org: TENANT,
      project: 'not-a-guid',
      secret: 's',
      secondary: 'c',
    });
    expect(result.success).toBe(false);
  });
});
