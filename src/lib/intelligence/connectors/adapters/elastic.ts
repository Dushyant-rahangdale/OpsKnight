import { ConnectorError } from '../http';
import { summarizeLogs, summarizeTraces, type RawSpan } from '../normalize';
import {
  asArray,
  asRecord,
  httpFor,
  uniqueNames,
  type AdapterContext,
  type ConnectorAdapter,
} from './types';

/** Elastic APM writes spans and transactions to these data streams. */
// 8.x data streams and 7.x indices; a pattern that matches nothing is ignored.
const APM_INDEX = 'traces-apm*,apm-*';

/** An Elasticsearch API key, or basic auth when a user name is stored with the password. */
function headers(context: AdapterContext): Record<string, string> {
  const { secret, secondary } = context.connection.credential;
  if (secret && secondary)
    return {
      authorization: `Basic ${Buffer.from(`${secondary}:${secret}`).toString('base64')}`,
    };
  return secret ? { authorization: `ApiKey ${secret}` } : {};
}

/** Reads an ECS field written either nested (`log: { level }`) or flat (`"log.level"`). */
const path = (record: Record<string, unknown>, dotted: string): unknown => {
  const flat = new Map(Object.entries(record)).get(dotted);
  if (flat !== undefined) return flat;
  let node: unknown = record;
  for (const key of dotted.split('.')) node = new Map(Object.entries(asRecord(node))).get(key);
  return node;
};

/** Newest first; an index without @timestamp sorts last instead of failing the whole search (400). */
const SORT = [{ '@timestamp': { order: 'desc', unmapped_type: 'date' } }];
/** A missing index or pattern is no data, not a 404 for the whole read. */
const SEARCH_OPTIONS = { query: { ignore_unavailable: 'true', allow_no_indices: 'true' } };

export const elasticAdapter: ConnectorAdapter = {
  async test(context) {
    await httpFor(context, headers(context)).getJson('/');
  },

  async apm(context, query) {
    if (query.view !== 'kpis' || !query.service)
      throw new ConnectorError('UNSUPPORTED', 'Service KPIs require a service selector');
    const index = encodeURIComponent(context.connection.project || APM_INDEX).replace(/%2C/g, ',');
    const body = asRecord(
      await httpFor(context, headers(context)).postJson(
        `/${index}/_search`,
        {
          size: 0,
          track_total_hits: true,
          query: {
            bool: {
              filter: [
                { term: { 'service.name': query.service } },
                { term: { 'processor.event': 'transaction' } },
                {
                  range: {
                    '@timestamp': {
                      gte: query.window.start.toISOString(),
                      lte: query.window.end.toISOString(),
                    },
                  },
                },
                ...(query.environment
                  ? [{ term: { 'service.environment': query.environment } }]
                  : []),
              ],
            },
          },
          aggs: {
            failures: { filter: { term: { 'event.outcome': 'failure' } } },
            latency: { percentiles: { field: 'transaction.duration.us', percents: [95] } },
            operations: { terms: { field: 'transaction.name', size: 5 } },
            versions: { terms: { field: 'service.version', size: 5 } },
          },
        },
        SEARCH_OPTIONS
      )
    );
    const total = asRecord(asRecord(body.hits).total).value;
    if (typeof total !== 'number' || !Number.isFinite(total))
      throw new ConnectorError('INVALID_RESPONSE', 'Transaction count was not returned');
    const aggs = asRecord(body.aggregations);
    const rawErrors = asRecord(aggs.failures).doc_count;
    const errors = typeof rawErrors === 'number' && Number.isFinite(rawErrors) ? rawErrors : null;
    const p95 = asRecord(asRecord(aggs.latency).values)['95.0'];
    return {
      kind: 'apm',
      view: 'kpis',
      service: query.service,
      summary: {
        transactions: total,
        errors,
        error_pct: total > 0 && errors !== null ? (errors / total) * 100 : null,
        p95_ms: typeof p95 === 'number' && Number.isFinite(p95) ? p95 / 1000 : null,
      },
      operations: asArray(asRecord(aggs.operations).buckets).slice(0, 5),
      versions: asArray(asRecord(aggs.versions).buckets).slice(0, 5),
      partial: body.timed_out === true || Number(asRecord(body._shards).failed ?? 0) > 0,
      coverage:
        body.timed_out === true || Number(asRecord(body._shards).failed ?? 0) > 0
          ? 'Partial transaction aggregate: timeout or failed shards excluded data.'
          : 'Aggregate of ingested transaction records; sampling and retention may limit coverage.',
    };
  },

  async logs(context, query) {
    const index = encodeURIComponent(context.connection.project || 'logs-*').replace(/%2C/g, ',');
    const body = await httpFor(context, headers(context)).postJson(
      `/${index}/_search`,
      {
        size: query.limit,
        track_total_hits: 10_000,
        sort: SORT,
        _source: [
          '@timestamp',
          'message',
          'log.level',
          'service.name',
          'host.name',
          'error.message',
        ],
        query: {
          bool: {
            must: [{ query_string: { query: query.query || '*', default_operator: 'AND' } }],
            filter: [
              {
                range: {
                  '@timestamp': {
                    gte: query.window.start.toISOString(),
                    lte: query.window.end.toISOString(),
                  },
                },
              },
            ],
          },
        },
      },
      SEARCH_OPTIONS
    );
    const hits = asRecord(asRecord(body).hits);
    const total = asRecord(hits.total).value;
    const lines = asArray(hits.hits).map(hit => {
      const source = asRecord(asRecord(hit)._source);
      return {
        at: Date.parse(String(source['@timestamp'] ?? '')),
        text: path(source, 'message') ?? path(source, 'error.message') ?? '',
        labels: {
          level: path(source, 'log.level'),
          trace_id: path(source, 'trace.id'),
          service: path(source, 'service.name'),
          environment: path(source, 'service.environment'),
          revision: path(source, 'service.version'),
          workload: path(source, 'kubernetes.pod.name'),
          host: path(source, 'host.name'),
        },
      };
    });
    return summarizeLogs(
      query.query,
      query.window,
      lines,
      typeof total === 'number' ? total : undefined
    );
  },

  /** Elastic APM: erroring or slow spans and transactions matching the query, as trace trees. */
  async traces(context, query) {
    const body = await httpFor(context, headers(context)).postJson(
      `/${encodeURIComponent(context.connection.project || APM_INDEX).replace(/%2C/g, ',')}/_search`,
      {
        size: 100,
        sort: SORT,
        _source: [
          '@timestamp',
          'trace.id',
          'span.id',
          'transaction.id',
          'parent.id',
          'service.name',
          'service.environment',
          'service.version',
          'kubernetes.pod.name',
          'span.name',
          'transaction.name',
          'span.duration.us',
          'transaction.duration.us',
          'event.outcome',
        ],
        query: {
          bool: {
            must: [{ query_string: { query: query.query || '*', default_operator: 'AND' } }],
            filter: [
              {
                range: {
                  '@timestamp': {
                    gte: query.window.start.toISOString(),
                    lte: query.window.end.toISOString(),
                  },
                },
              },
              // One trace when asked for one: every span and transaction of that trace id.
              ...(query.traceId ? [{ term: { 'trace.id': query.traceId } }] : []),
            ],
          },
        },
      },
      SEARCH_OPTIONS
    );
    const spans: RawSpan[] = asArray(asRecord(asRecord(body).hits).hits).map(hit => {
      const source = asRecord(asRecord(hit)._source);
      const micros = Number(
        path(source, 'span.duration.us') ?? path(source, 'transaction.duration.us')
      );
      return {
        traceId: String(path(source, 'trace.id') ?? ''),
        spanId: String(path(source, 'span.id') ?? path(source, 'transaction.id') ?? ''),
        parentId:
          typeof path(source, 'parent.id') === 'string'
            ? (path(source, 'parent.id') as string)
            : null,
        service: path(source, 'service.name'),
        environment: path(source, 'service.environment'),
        revision: path(source, 'service.version'),
        workload: path(source, 'kubernetes.pod.name'),
        name: path(source, 'span.name') ?? path(source, 'transaction.name'),
        startMs: Date.parse(String(source['@timestamp'] ?? '')),
        durationMs: Number.isFinite(micros) ? micros / 1_000 : 0,
        error: path(source, 'event.outcome') === 'failure',
      };
    });
    return summarizeTraces(query.window, spans);
  },

  /** Service names seen by APM in the last hour (binding suggestions). */
  async services(context) {
    const body = await httpFor(context, headers(context)).postJson(
      `/${encodeURIComponent(context.connection.project || APM_INDEX).replace(/%2C/g, ',')}/_search`,
      {
        size: 0,
        query: { range: { '@timestamp': { gte: 'now-1h' } } },
        aggs: { services: { terms: { field: 'service.name', size: 500 } } },
      },
      SEARCH_OPTIONS
    );
    const buckets = asArray(asRecord(asRecord(asRecord(body).aggregations).services).buckets);
    return uniqueNames(buckets.map(bucket => asRecord(bucket).key));
  },
};
