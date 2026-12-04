import { createHash } from 'node:crypto';
import { ConnectorError } from '../http';
import {
  summarizeLogs,
  summarizeTraces,
  summarizeSeries,
  type RawSeries,
  type TimeWindow,
} from '../normalize';
import {
  asArray,
  asRecord,
  httpFor,
  uniqueNames,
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
/** Entra ID authority and Log Analytics token scope for the cloud of the saved address (public, US Gov, China). */
export function azureCloud(baseUrl: string): { identity: string; scope: string } {
  const host = new URL(baseUrl).hostname;
  if (host.endsWith('loganalytics.us'))
    return {
      identity: 'https://login.microsoftonline.us',
      scope: 'https://api.loganalytics.us/.default',
    };
  if (host.endsWith('loganalytics.azure.cn'))
    return {
      identity: 'https://login.chinacloudapi.cn',
      scope: 'https://api.loganalytics.azure.cn/.default',
    };
  return {
    identity: 'https://login.microsoftonline.com',
    scope: 'https://api.loganalytics.io/.default',
  };
}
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

async function token(
  context: AdapterContext,
  fresh = false,
  scope = azureCloud(context.connection.baseUrl).scope
): Promise<string> {
  const { tenant } = ids(context);
  const { credential, id } = context.connection;
  const key = `${id}:${scope}:${createHash('sha256').update(`${tenant}\n${credential.secondary}\n${credential.secret}`).digest('hex')}`;
  const cached = tokens.get(key);
  if (!fresh && cached && cached.expiresAt > Date.now()) return cached.token;
  const grant = asRecord(
    await httpFor(context).postJson('', null, {
      absoluteUrl: `${azureCloud(context.connection.baseUrl).identity}/${encodeURIComponent(tenant)}/oauth2/v2.0/token`,
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      rawBody: new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: credential.secondary!,
        client_secret: credential.secret!,
        scope,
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
      const raw = row[column.index];
      const value = raw === null || raw === undefined ? NaN : Number(raw);
      // eslint-disable-next-line security/detect-object-injection -- position within the series array
      if (Number.isFinite(value)) series[position].points.push([at, value]);
    });
  }
  for (const entry of series) entry.points.sort((a, b) => a[0] - b[0]);
  return series;
}

/** Azure Resource Manager for the same cloud as the saved Log Analytics address (public, US Gov or China). */
function armRoot(context: AdapterContext): string {
  const host = new URL(context.connection.baseUrl).hostname;
  if (host.endsWith('loganalytics.us')) return 'https://management.usgovcloudapi.net';
  if (host.endsWith('loganalytics.azure.cn')) return 'https://management.chinacloudapi.cn';
  return 'https://management.azure.com';
}

const RESOURCE_ID =
  /^(?!.*\.\.)\/subscriptions\/[0-9a-f-]{36}\/resourceGroups\/[A-Za-z0-9._()-]{1,90}\/providers\/[A-Za-z0-9.]{1,100}\/[A-Za-z0-9._/-]{1,300}$/i;
const METRIC_NAME = /^[A-Za-z0-9 ._/-]{1,60}$/;
const isMetricNames = (value: string) => {
  const names = value.split(',');
  return names.length <= 10 && names.every(name => METRIC_NAME.test(name));
};

/**
 * `resource=<Azure resource id> metric=<name[,name]>`: platform metrics of one resource through Azure Monitor
 * Metrics (ARM), averaged per 5 minutes. Needs Monitoring Reader on the resource.
 */
async function armSeries(context: AdapterContext, query: MetricsQuery): Promise<RawSeries[]> {
  ids(context);
  const resource = /(?:^|\s)resource=(\S+)/.exec(query.query)?.[1] ?? '';
  const metric = /(?:^|\s)metric=([^=]+?)(?=\s+\w+=|$)/.exec(query.query)?.[1]?.trim() ?? '';
  if (!RESOURCE_ID.test(resource) || !isMetricNames(metric))
    throw new ConnectorError('UNSUPPORTED', 'Use resource=<Azure resource id> metric=<names>');
  const root = armRoot(context);
  const body = asRecord(
    await httpFor(context, {
      authorization: `Bearer ${await token(context, false, `${root}/.default`)}`,
    }).getJson('', {
      absoluteUrl: `${root}${resource}/providers/microsoft.insights/metrics`,
      query: {
        'api-version': '2023-10-01',
        metricnames: metric,
        timespan: `${query.window.start.toISOString()}/${query.window.end.toISOString()}`,
        interval: 'PT5M',
        aggregation: 'Average',
      },
    })
  );
  return asArray(body.value).map(item => {
    const entry = asRecord(item);
    return {
      labels: { metric: asRecord(entry.name).value },
      points: asArray(asRecord(asArray(entry.timeseries)[0]).data).flatMap(point => {
        const row = asRecord(point);
        const at = Date.parse(String(row.timeStamp ?? ''));
        const value = Number(row.average);
        return Number.isFinite(at) && row.average !== undefined && Number.isFinite(value)
          ? [[at, value] as [number, number]]
          : [];
      }),
    };
  });
}

const isArmQuery = (query: string) => /^\s*resource=/.test(query);

export const azureMonitorAdapter: ConnectorAdapter = {
  async test(context) {
    await kql(context, 'print ok = 1', {
      start: new Date(Date.now() - 60_000),
      end: new Date(),
    });
  },

  async metrics(context, query) {
    const series = isArmQuery(query.query)
      ? await armSeries(context, query)
      : await azureSeries(context, query);
    return summarizeSeries(query.query, query.window, series);
  },

  series: (context, query) =>
    isArmQuery(query.query) ? armSeries(context, query) : azureSeries(context, query),

  /**
   * Service names: Application Insights role names seen in the last day, plus resources tagged `service` in
   * Azure Resource Graph (when the app may read subscriptions).
   */
  async services(context) {
    const now = new Date();
    const roles = await kql(context, 'AppRequests | distinct AppRoleName | take 300', {
      start: new Date(now.getTime() - 86_400_000),
      end: now,
    });
    const names: unknown[] = roles.rows.map(row => row[0]);
    const root = armRoot(context);
    const graph = await httpFor(context, {
      authorization: `Bearer ${await token(context, false, `${root}/.default`)}`,
    })
      .postJson(
        '',
        {
          query:
            "Resources | where isnotempty(tags['service']) | project service = tostring(tags['service']) | distinct service | take 200",
        },
        {
          absoluteUrl: `${root}/providers/Microsoft.ResourceGraph/resources?api-version=2022-10-01`,
        }
      )
      .catch(() => null);
    for (const row of asArray(asRecord(graph).data)) names.push(asRecord(row).service);
    return uniqueNames(names);
  },

  async traces(context, query) {
    const traceId = query.traceId;
    const service = /(?:^|\s)service=([A-Za-z0-9._:/-]{1,128})(?:\s|$)/.exec(
      query.query ?? ''
    )?.[1];
    if (traceId && !/^[0-9a-f]{32}$/i.test(traceId))
      throw new ConnectorError('UNSUPPORTED', 'Invalid Azure operation ID');
    if (!traceId && !service)
      throw new ConnectorError('UNSUPPORTED', 'A service or exact operation ID is required');
    const filter = traceId ? `OperationId == '${traceId}'` : `AppRoleName == '${service}'`;
    const table = await kql(
      context,
      `union withsource=Table AppRequests, AppDependencies, AppExceptions | where ${filter} | project TimeGenerated, OperationId, Id, ParentId, AppRoleName, Name, DurationMs, Success, ExceptionType | take 200`,
      query.window
    );
    return summarizeTraces(
      query.window,
      table.rows.map((row, index) => {
        const field = (name: string) =>
          row[table.columns.findIndex(column => column.name === name)];
        return {
          traceId: String(field('OperationId') ?? ''),
          operationId: field('OperationId'),
          spanId: String(field('Id') ?? `exception-${index}`),
          parentId: typeof field('ParentId') === 'string' ? String(field('ParentId')) : null,
          service: field('AppRoleName'),
          name: field('Name') ?? field('ExceptionType'),
          startMs: Date.parse(String(field('TimeGenerated'))),
          durationMs: Number(field('DurationMs') ?? 0),
          error: field('Success') === false || Boolean(field('ExceptionType')),
        };
      })
    );
  },

  async logs(context, query) {
    // Newest first: `take` alone returns arbitrary rows. Every Log Analytics table has TimeGenerated.
    const text = /\|\s*(?:take|limit|top|order|sort)\b/i.test(query.query)
      ? query.query
      : `${query.query} | order by TimeGenerated desc | take ${query.limit}`;
    const table = await kql(context, text, query.window);
    const at = table.columns.findIndex(column => column.type === 'datetime');
    const message = table.columns.findIndex(column =>
      /^(message|outermessage|renderedmessage|body|logmessage|syslogmessage)$/i.test(column.name)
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
