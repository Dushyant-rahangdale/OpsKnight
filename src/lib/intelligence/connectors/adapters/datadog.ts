import { ConnectorError } from '../http';
import {
  summarizeLogs,
  summarizeSeries,
  summarizeTraces,
  type RawSeries,
  type RawSpan,
} from '../normalize';
import {
  asArray,
  asRecord,
  httpFor,
  seconds,
  uniqueNames,
  type AdapterContext,
  type ConnectorAdapter,
  type MetricsQuery,
} from './types';

/** Datadog authenticates with an API key and an application key, both stored encrypted. */
function headers(context: AdapterContext): Record<string, string> {
  const { secret, secondary } = context.connection.credential;
  return {
    ...(secret ? { 'dd-api-key': secret } : {}),
    ...(secondary ? { 'dd-application-key': secondary } : {}),
  };
}

async function ddSeries(context: AdapterContext, query: MetricsQuery): Promise<RawSeries[]> {
  const body = await httpFor(context, headers(context)).getJson('/api/v1/query', {
    query: {
      from: seconds(query.window.start),
      to: seconds(query.window.end),
      query: query.query,
    },
  });
  const series = asArray(asRecord(body).series).map(item => {
    const entry = asRecord(item);
    return {
      labels: { metric: entry.metric, scope: entry.scope },
      points: asArray(entry.pointlist).flatMap(point => {
        const pair = asArray(point);
        const at = Number(pair[0]);
        const value = Number(pair[1]);
        return pair[1] !== null && Number.isFinite(at) && Number.isFinite(value)
          ? [[at, value] as [number, number]]
          : [];
      }),
    };
  });
  return series;
}

const TRACE_ID = /^(?:[0-9a-f]{1,32}|[0-9]{1,39})$/i;

export const datadogAdapter: ConnectorAdapter = {
  async test(context) {
    await httpFor(context, headers(context)).getJson('/api/v1/validate');
  },

  async metrics(context, query) {
    return summarizeSeries(query.query, query.window, await ddSeries(context, query));
  },

  series: (context, query) => ddSeries(context, query),

  async apm(context, query) {
    if (query.view !== 'kpis' || !query.service)
      throw new ConnectorError('UNSUPPORTED', 'Service KPIs require a service selector');
    const http = httpFor(context, headers(context));
    const filter = `service:${JSON.stringify(query.service)}${query.environment ? ` env:${JSON.stringify(query.environment)}` : ''}`;
    const aggregate = async (errors: boolean) => {
      const body = asRecord(
        await http.postJson('/api/v2/spans/analytics/aggregate', {
          data: {
            type: 'aggregate_request',
            attributes: {
              filter: {
                from: query.window.start.toISOString(),
                to: query.window.end.toISOString(),
                query: `${filter}${errors ? ' status:error' : ''}`,
              },
              compute: errors
                ? [{ aggregation: 'count', type: 'total' }]
                : [
                    { aggregation: 'count', type: 'total' },
                    { aggregation: 'pc95', metric: '@duration', type: 'total' },
                  ],
            },
          },
        })
      );
      if (!Array.isArray(body.data))
        throw new ConnectorError('INVALID_RESPONSE', 'Span aggregate buckets were not returned');
      if (!body.data.length) return { c0: 0 };
      const first = asRecord(body.data[0]);
      return asRecord(asRecord(first.attributes).compute);
    };
    const total = await aggregate(false);
    const failures = await aggregate(true);
    const spans = typeof total.c0 === 'number' ? total.c0 : 0;
    const errors = typeof failures.c0 === 'number' ? failures.c0 : null;
    return {
      kind: 'apm',
      view: 'kpis',
      service: query.service,
      summary: {
        spans,
        errors,
        error_pct: spans > 0 && errors !== null ? (errors / spans) * 100 : null,
        p95_ms: typeof total.c1 === 'number' && Number.isFinite(total.c1) ? total.c1 / 1e6 : null,
      },
      coverage:
        'Indexed-span aggregate; ingestion sampling and retention limit coverage. Span latency is not necessarily HTTP request latency.',
    };
  },

  async logs(context, query) {
    const body = await httpFor(context, headers(context)).postJson('/api/v2/logs/events/search', {
      filter: {
        query: query.query,
        from: query.window.start.toISOString(),
        to: query.window.end.toISOString(),
      },
      sort: '-timestamp',
      page: { limit: query.limit },
    });
    const lines = asArray(asRecord(body).data).map(item => {
      const attributes = asRecord(asRecord(item).attributes);
      return {
        at: Date.parse(String(attributes.timestamp ?? '')),
        text: attributes.message,
        labels: { service: attributes.service, status: attributes.status, host: attributes.host },
      };
    });
    return summarizeLogs(query.query, query.window, lines);
  },

  /** Services from the Datadog service catalog. */
  async services(context) {
    const body = asRecord(
      await httpFor(context, headers(context)).getJson('/api/v2/services/definitions', {
        query: { 'page[size]': 100 },
      })
    );
    return uniqueNames(
      asArray(body.data).map(item => {
        const schema = asRecord(asRecord(asRecord(item).attributes).schema);
        return schema['dd-service'] ?? asRecord(schema.info)['dd-service'];
      })
    );
  },

  async traces(context, query) {
    const filter =
      query.traceId && TRACE_ID.test(query.traceId)
        ? `trace_id:${query.traceId}`
        : query.query || 'status:error';
    const body = await httpFor(context, headers(context)).getJson('/api/v2/spans/events', {
      query: {
        'filter[query]': filter,
        'filter[from]': query.window.start.toISOString(),
        'filter[to]': query.window.end.toISOString(),
        'page[limit]': 100,
        sort: '-timestamp',
      },
    });
    const spans: RawSpan[] = asArray(asRecord(body).data).map(item => {
      const attributes = asRecord(asRecord(item).attributes);
      const start = Date.parse(String(attributes.start_timestamp ?? ''));
      const end = Date.parse(String(attributes.end_timestamp ?? ''));
      return {
        traceId: String(attributes.trace_id ?? ''),
        spanId: String(attributes.span_id ?? ''),
        parentId:
          attributes.parent_id && attributes.parent_id !== '0'
            ? String(attributes.parent_id)
            : null,
        service: attributes.service,
        environment: attributes.env ?? asRecord(attributes.custom).env,
        revision: attributes.version ?? asRecord(attributes.custom).version,
        workload: asRecord(attributes.custom)['kube_deployment'],
        name: attributes.resource_name ?? attributes.operation_name,
        startMs: start,
        durationMs: Number.isFinite(end - start) ? end - start : 0,
        error: attributes.status === 'error' || attributes.error === true,
      };
    });
    return summarizeTraces(query.window, spans);
  },
};
