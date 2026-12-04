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
 * New Relic through NerdGraph (POST /graphql): NRQL for metrics (TIMESERIES queries) and logs (FROM Log). A User
 * API key with read access is the secret, the numeric account id is `org`. Every query gets the window as
 * SINCE/UNTIL appended, so a recipe never needs a time clause. NerdGraph reports query errors in a 200
 * response; those become connector errors, never data.
 */
const ACCOUNT = /^\d{1,12}$/;
const TIME_FIELDS = new Set(['beginTimeSeconds', 'endTimeSeconds', 'timestamp', 'facet']);

function account(context: AdapterContext): number {
  const id = context.connection.org ?? '';
  if (!ACCOUNT.test(id))
    throw new ConnectorError('UNSUPPORTED', 'A numeric New Relic account id is required');
  return Number(id);
}

const headers = (context: AdapterContext): Record<string, string> =>
  context.connection.credential.secret ? { 'api-key': context.connection.credential.secret } : {};

/** The query with the window, unless the recipe already names one. */
export function withWindow(nrql: string, window: TimeWindow): string {
  const query = nrql.trim().replace(/;+$/, '');
  if (/\bSINCE\b/i.test(query)) return query;
  return `${query} SINCE ${window.start.getTime()} UNTIL ${window.end.getTime()}`;
}

async function nrql(context: AdapterContext, query: string): Promise<Record<string, unknown>[]> {
  const body = asRecord(
    await httpFor(context, headers(context)).postJson('/graphql', {
      query:
        'query($account: Int!, $nrql: Nrql!) { actor { account(id: $account) { nrql(query: $nrql, timeout: 10) { results } } } }',
      variables: { account: account(context), nrql: query },
    })
  );
  const errors = asArray(body.errors);
  if (errors.length)
    throw new ConnectorError(
      'HTTP_ERROR',
      `New Relic rejected the query: ${String(asRecord(errors[0]).message ?? 'error').slice(0, 200)}`
    );
  const results = asRecord(asRecord(asRecord(asRecord(body.data).actor).account).nrql).results;
  return asArray(results).map(asRecord);
}

async function nrSeries(context: AdapterContext, query: MetricsQuery): Promise<RawSeries[]> {
  const rows = await nrql(context, withWindow(query.query, query.window));
  const series = new Map<string, RawSeries>();
  for (const row of rows) {
    const at = Number(row.beginTimeSeconds ?? row.timestamp) * (row.beginTimeSeconds ? 1_000 : 1);
    if (!Number.isFinite(at)) continue;
    const facet = typeof row.facet === 'string' ? row.facet : '';
    for (const [name, raw] of Object.entries(row)) {
      if (TIME_FIELDS.has(name)) continue;
      const values = Object.values(asRecord(raw)).filter(
        (value): value is number => typeof value === 'number' && Number.isFinite(value)
      );
      const value =
        typeof raw === 'number'
          ? raw
          : Number(asRecord(raw).result ?? (values.length === 1 ? values[0] : NaN));
      if (!Number.isFinite(value)) continue;
      const key = `${name}|${facet}`;
      const entry = series.get(key) ?? {
        labels: { aggregate: name, ...(facet ? { facet } : {}) },
        points: [],
      };
      entry.points.push([at, value]);
      series.set(key, entry);
    }
  }
  return [...series.values()];
}

export const newRelicAdapter: ConnectorAdapter = {
  async test(context) {
    account(context);
    await httpFor(context, headers(context)).postJson('/graphql', {
      query: '{ actor { user { id } } }',
    });
  },

  async metrics(context, query) {
    return summarizeSeries(query.query, query.window, await nrSeries(context, query));
  },

  series: (context, query) => nrSeries(context, query),

  async logs(context, query) {
    const rows = await nrql(
      context,
      withWindow(
        /\bLIMIT\b/i.test(query.query) ? query.query : `${query.query} LIMIT ${query.limit}`,
        query.window
      )
    );
    return summarizeLogs(
      query.query,
      query.window,
      rows.map(row => ({
        at: Number(row.timestamp),
        text: row.message ?? row['error.message'] ?? '',
        labels: {
          level: row.level,
          service: row['entity.name'] ?? row['service.name'],
          trace_id: row['trace.id'],
        },
      }))
    );
  },

  async traces(context, query) {
    if (query.traceId && !/^(?:[0-9a-f]{16}|[0-9a-f]{32})$/i.test(query.traceId))
      throw new ConnectorError('UNSUPPORTED', 'Invalid exact trace ID');
    const text = query.traceId
      ? `SELECT * FROM Span WHERE trace.id = '${query.traceId}' LIMIT 200`
      : `${query.query ?? 'SELECT * FROM Span WHERE error IS true'} LIMIT 200`;
    const rows = await nrql(context, withWindow(text, query.window));
    return summarizeTraces(
      query.window,
      rows.map(row => ({
        traceId: String(row['trace.id'] ?? ''),
        spanId: String(row.guid ?? row.id ?? ''),
        parentId: typeof row['parent.id'] === 'string' ? row['parent.id'] : null,
        service: row['service.name'] ?? row.appName ?? row['entity.name'],
        environment: row.environment ?? row['deployment.environment.name'],
        revision: row['service.version'],
        workload: row['k8s.deployment.name'],
        name: row.name,
        startMs: Number(row.timestamp),
        durationMs:
          typeof row['duration.ms'] === 'number'
            ? row['duration.ms']
            : Number(row.duration ?? 0) * 1000,
        error: row.error === true || Boolean(row['error.class']),
      }))
    );
  },

  /** APM application names, from NerdGraph entity search (binding suggestions). */
  async services(context) {
    account(context);
    const body = asRecord(
      await httpFor(context, headers(context)).postJson('/graphql', {
        query:
          'query($query: String!) { actor { entitySearch(query: $query) { results { entities { name } } } } }',
        variables: {
          query: `domain = 'APM' AND type = 'APPLICATION' AND accountId = ${account(context)}`,
        },
      })
    );
    const entities = asRecord(
      asRecord(asRecord(asRecord(body.data).actor).entitySearch).results
    ).entities;
    return uniqueNames(asArray(entities).map(entity => asRecord(entity).name));
  },
};
