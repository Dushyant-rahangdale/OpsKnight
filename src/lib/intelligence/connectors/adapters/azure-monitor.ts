import { createHash } from 'node:crypto';
import { ConnectorError } from '../http';
import { summarizeLogs, summarizeSeries, type RawSeries, type TimeWindow } from '../normalize';
import {
  asArray,
  asRecord,
  httpFor,
  type AdapterContext,
  type ConnectorAdapter,
  type MetricsQuery,
} from './types';

/**
 * Azure Monitor through the Log Analytics query API (KQL), which also holds workspace-based Application Insights
 * tables (AppRequests, AppTraces, AppExceptions) and platform metrics (AzureMetrics). Entra ID client
 * credentials: the tenant id is `org`, the Log Analytics workspace id is `project`, the client id is the
 * secondary credential and the client secret the secret; the app needs only "Log Analytics Reader". The token is
 * cached in process memory until shortly before it expires and only ever sent to the query API.
 */
const IDENTITY = 'https://login.microsoftonline.com';
const SCOPE = 'https://api.loganalytics.io/.default';
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TOKEN_SKEW_MS = 60_000;

const tokens = new Map<string, { token: string; expiresAt: number }>();
/** For tests. */
export const clearAzureTokens = () => tokens.clear();

/** Only the Log Analytics query API (public or sovereign cloud) ever receives the token. */
function assertQueryHost(baseUrl: string): void {
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    throw new ConnectorError('BLOCKED', 'This address is not allowed');
  }
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    !/(^|\.)loganalytics\.(io|us|azure\.cn)$|(^|\.)loganalytics\.azure\.com$/.test(url.hostname)
  )
    throw new ConnectorError('BLOCKED', 'This address is not allowed');
}

function ids(context: AdapterContext): { tenant: string; workspace: string } {
  const { org, project, credential } = context.connection;
  // Before anything else, so a bad address never causes the client secret to be sent.
  assertQueryHost(context.connection.baseUrl);
  if (!org || !GUID.test(org) || !project || !GUID.test(project))
    throw new ConnectorError(
      'UNSUPPORTED',
      'The tenant id and Log Analytics workspace id are required'
    );
  if (!credential.secret || !credential.secondary)
    throw new ConnectorError('UNSUPPORTED', 'The client id and client secret are required');
  return { tenant: org, workspace: project };
}

async function token(context: AdapterContext, fresh = false): Promise<string> {
  const { tenant } = ids(context);
  const { credential, id } = context.connection;
  const key = `${id}:${createHash('sha256').update(`${tenant}\n${credential.secondary}\n${credential.secret}`).digest('hex')}`;
  const cached = tokens.get(key);
  if (!fresh && cached && cached.expiresAt > Date.now()) return cached.token;
  const grant = asRecord(
    await httpFor(context).postJson('', null, {
      absoluteUrl: `${IDENTITY}/${encodeURIComponent(tenant)}/oauth2/v2.0/token`,
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      rawBody: new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: credential.secondary!,
        client_secret: credential.secret!,
        scope: SCOPE,
      }).toString(),
    })
  );
  if (typeof grant.access_token !== 'string' || !grant.access_token)
    throw new ConnectorError('INVALID_RESPONSE', 'Entra ID returned no token');
  const lifetime = Number(grant.expires_in);
  tokens.set(key, {
    token: grant.access_token,
    expiresAt:
      Date.now() + (Number.isFinite(lifetime) ? lifetime * 1_000 : 300_000) - TOKEN_SKEW_MS,
  });
  return grant.access_token;
}

interface Table {
  columns: Array<{ name: string; type: string }>;
  rows: unknown[][];
}

/** One KQL query over the window; a 401 refreshes the token once. */
async function kql(context: AdapterContext, query: string, window: TimeWindow): Promise<Table> {
  const { workspace } = ids(context);
  const attempt = async (fresh: boolean) =>
    httpFor(context, { authorization: `Bearer ${await token(context, fresh)}` }).postJson(
      `/v1/workspaces/${encodeURIComponent(workspace)}/query`,
      { query, timespan: `${window.start.toISOString()}/${window.end.toISOString()}` }
    );
  let body: unknown;
  try {
    body = await attempt(false);
  } catch (error) {
    if (error instanceof ConnectorError && error.status === 401) body = await attempt(true);
    else throw error;
  }
  const table = asRecord(asArray(asRecord(body).tables)[0]);
  return {
    columns: asArray(table.columns).map(column => {
      const entry = asRecord(column);
      return { name: String(entry.name ?? ''), type: String(entry.type ?? '') };
    }),
    rows: asArray(table.rows).map(row => asArray(row)),
  };
}

async function azureSeries(context: AdapterContext, query: MetricsQuery): Promise<RawSeries[]> {
  const table = await kql(context, query.query, query.window);
  const time = table.columns.findIndex(column => column.type === 'datetime');
  if (time < 0)
    throw new ConnectorError(
      'UNSUPPORTED',
      'The query must return a time column (bin(TimeGenerated, …))'
    );
  const numeric = table.columns
    .map((column, index) => ({ ...column, index }))
    .filter(column => ['real', 'long', 'int', 'decimal'].includes(column.type));
  const series = numeric.map(column => ({
    labels: { column: column.name },
    points: [] as Array<[number, number]>,
  }));
  for (const row of table.rows) {
    // eslint-disable-next-line security/detect-object-injection -- index of a column in this table
    const at = Date.parse(String(row[time]));
    if (!Number.isFinite(at)) continue;
    numeric.forEach((column, position) => {
      const value = Number(row[column.index]);
      // eslint-disable-next-line security/detect-object-injection -- position within the series array
      if (Number.isFinite(value)) series[position].points.push([at, value]);
    });
  }
  for (const entry of series) entry.points.sort((a, b) => a[0] - b[0]);
  return series;
}

export const azureMonitorAdapter: ConnectorAdapter = {
  async test(context) {
    await kql(context, 'print ok = 1', {
      start: new Date(Date.now() - 60_000),
      end: new Date(),
    });
  },

  async metrics(context, query) {
    return summarizeSeries(query.query, query.window, await azureSeries(context, query));
  },

  series: (context, query) => azureSeries(context, query),

  async logs(context, query) {
    const text = /\|\s*take\b|\|\s*limit\b/i.test(query.query)
      ? query.query
      : `${query.query} | take ${query.limit}`;
    const table = await kql(context, text, query.window);
    const at = table.columns.findIndex(column => column.type === 'datetime');
    const message = table.columns.findIndex(column =>
      /^(message|outermessage|renderedmessage|body)$/i.test(column.name)
    );
    return summarizeLogs(
      query.query,
      query.window,
      table.rows.map(row => ({
        // eslint-disable-next-line security/detect-object-injection -- column index of this table
        at: at >= 0 ? Date.parse(String(row[at])) : Number.NaN,
        // eslint-disable-next-line security/detect-object-injection -- column index of this table
        text: message >= 0 ? row[message] : (row.find(cell => typeof cell === 'string') ?? ''),
      }))
    );
  },
};
