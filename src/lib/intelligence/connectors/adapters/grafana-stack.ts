import { ConnectorError } from '../http';
import {
  summarizeLogs,
  summarizeSeries,
  summarizeTraces,
  type RawLogLine,
  type RawSeries,
  type RawSpan,
} from '../normalize';
import {
  asArray,
  asRecord,
  autoStep,
  bearerOrBasic,
  httpFor,
  seconds,
  uniqueNames,
  type AdapterContext,
  type ConnectorAdapter,
  type LogsQuery,
  type MetricsQuery,
  type TracesQuery,
} from './types';

/* Prometheus, Loki and Tempo speak their own HTTP APIs; Grafana proxies the same APIs through a data source. */

function promMatrix(body: unknown): RawSeries[] {
  const data = asRecord(asRecord(body).data);
  return asArray(data.result).map(item => {
    const entry = asRecord(item);
    const values = asArray(entry.values).length ? asArray(entry.values) : [entry.value];
    return {
      labels: asRecord(entry.metric),
      points: values.flatMap(point => {
        const pair = asArray(point);
        const at = Number(pair[0]) * 1000;
        const value = Number(pair[1]);
        return Number.isFinite(at) && Number.isFinite(value)
          ? [[at, value] as [number, number]]
          : [];
      }),
    };
  });
}

async function promRange(context: AdapterContext, prefix: string, query: MetricsQuery) {
  return summarizeSeries(query.query, query.window, await promSeries(context, prefix, query));
}

async function promSeries(
  context: AdapterContext,
  prefix: string,
  query: MetricsQuery
): Promise<RawSeries[]> {
  const http = httpFor(context, {
    ...bearerOrBasic(context.connection.credential),
    ...grafanaOrg(context),
  });
  const body = await http.getJson(`${prefix}/api/v1/query_range`, {
    query: {
      query: query.query,
      start: seconds(query.window.start),
      end: seconds(query.window.end),
      step: autoStep(query.window, query.stepSeconds),
    },
  });
  if (asRecord(body).status !== 'success')
    throw new ConnectorError('INVALID_RESPONSE', 'The query was not accepted');
  return promMatrix(body);
}

const nanos = (date: Date) => `${BigInt(date.getTime()) * BigInt(1_000_000)}`;

async function lokiRange(context: AdapterContext, prefix: string, query: LogsQuery) {
  const http = httpFor(context, {
    ...bearerOrBasic(context.connection.credential),
    ...grafanaOrg(context),
  });
  const body = await http.getJson(`${prefix}/loki/api/v1/query_range`, {
    query: {
      query: query.query,
      start: nanos(query.window.start),
      end: nanos(query.window.end),
      limit: query.limit,
      direction: 'backward',
    },
  });
  const lines: RawLogLine[] = asArray(asRecord(asRecord(body).data).result).flatMap(item => {
    const stream = asRecord(item);
    const labels = asRecord(stream.stream);
    return asArray(stream.values).map(value => {
      const pair = asArray(value);
      const metadata = asRecord(pair[2]);
      return {
        at: Number(String(pair[0] ?? '0').slice(0, -6)),
        text: pair[1],
        labels: { trace_id: metadata.trace_id ?? labels.trace_id, ...labels, ...metadata },
      };
    });
  });
  return summarizeLogs(query.query, query.window, lines);
}

function grafanaOrg(context: AdapterContext): Record<string, string> {
  return context.connection.kind === 'GRAFANA' && context.connection.org
    ? { 'x-grafana-org-id': context.connection.org }
    : {};
}

/** Tempo returns OTLP JSON: resource batches of scope spans. Both the v1 and v2 envelope shapes are read. */
export function otlpSpans(body: unknown): RawSpan[] {
  const root = asRecord(body);
  const batches = asArray(root.batches).length
    ? asArray(root.batches)
    : asArray(root.resourceSpans).length
      ? asArray(root.resourceSpans)
      : asArray(asRecord(root.trace).resourceSpans);
  const spans: RawSpan[] = [];
  for (const batch of batches) {
    const record = asRecord(batch);
    const service =
      asArray(asRecord(record.resource).attributes)
        .map(asRecord)
        .find(attribute => attribute.key === 'service.name')?.value ?? {};
    const serviceName = asRecord(service).stringValue ?? 'unknown';
    const attributes = new Map(
      asArray(asRecord(record.resource).attributes)
        .map(asRecord)
        .map(attribute => [attribute.key, asRecord(attribute.value).stringValue])
    );
    const scopes = [...asArray(record.scopeSpans), ...asArray(record.instrumentationLibrarySpans)];
    for (const scope of scopes)
      for (const raw of asArray(asRecord(scope).spans)) {
        const span = asRecord(raw);
        const start = Number(String(span.startTimeUnixNano ?? '0').slice(0, -6));
        const end = Number(String(span.endTimeUnixNano ?? '0').slice(0, -6));
        const status = asRecord(span.status).code;
        spans.push({
          traceId: String(span.traceId ?? ''),
          spanId: String(span.spanId ?? ''),
          parentId: span.parentSpanId ? String(span.parentSpanId) : null,
          service: serviceName,
          environment:
            attributes.get('deployment.environment.name') ??
            attributes.get('deployment.environment'),
          revision: attributes.get('service.version'),
          workload: attributes.get('k8s.deployment.name') ?? attributes.get('k8s.statefulset.name'),
          name: span.name,
          startMs: start,
          durationMs: Math.max(0, end - start),
          error: status === 2 || status === 'STATUS_CODE_ERROR',
        });
      }
  }
  return spans;
}

const TRACE_ID = /^(?:[0-9a-f]{16}|[0-9a-f]{32})$/i;

async function tempoTraces(context: AdapterContext, query: TracesQuery) {
  const http = httpFor(context, bearerOrBasic(context.connection.credential));
  if (query.traceId) {
    if (!TRACE_ID.test(query.traceId))
      throw new ConnectorError('INVALID_RESPONSE', 'Not a valid trace id');
    const body = await http.getJson(`/api/traces/${query.traceId}`);
    return summarizeTraces(
      query.window,
      otlpSpans(body).map(span => ({ ...span, traceId: query.traceId! }))
    );
  }
  const q = query.query || '{ status = error }';
  // A matching trace has an error somewhere; its search root does not establish which span failed.
  const body = await http.getJson('/api/search', {
    query: {
      q,
      start: seconds(query.window.start),
      end: seconds(query.window.end),
      limit: 5,
    },
  });
  // A search returns one root summary per trace; the model can then ask for one trace by id.
  const roots: RawSpan[] = asArray(asRecord(body).traces).map(item => {
    const trace = asRecord(item);
    return {
      traceId: String(trace.traceID ?? trace.traceId ?? ''),
      spanId: 'root',
      service: trace.rootServiceName,
      name: trace.rootTraceName,
      startMs: Number(String(trace.startTimeUnixNano ?? '0').slice(0, -6)),
      durationMs: Number(trace.durationMs ?? 0),
      error: false,
    };
  });
  return { ...summarizeTraces(query.window, roots), searchOnly: true };
}

/** Label API reads, shared by Prometheus and the Grafana proxy. Inputs are validated names, never PromQL. */
async function promLabelValues(
  context: AdapterContext,
  prefix: string,
  label: string,
  match: string
): Promise<string[]> {
  const http = httpFor(context, {
    ...bearerOrBasic(context.connection.credential),
    ...grafanaOrg(context),
  });
  const body = asRecord(
    await http.getJson(`${prefix}/api/v1/label/${encodeURIComponent(label)}/values`, {
      query: { 'match[]': match },
    })
  );
  if (body.status !== 'success')
    throw new ConnectorError('INVALID_RESPONSE', 'The label query was not accepted');
  return asArray(body.data).filter((value): value is string => typeof value === 'string');
}

const metricNames = (context: AdapterContext, prefix: string, namePrefix: string) =>
  // The prefix is restricted to metric-name characters, none of which are regex metacharacters.
  promLabelValues(context, prefix, '__name__', `{__name__=~"${namePrefix}.*"}`).then(names =>
    names.filter(name => name.startsWith(namePrefix))
  );

async function promExemplars(context: AdapterContext, prefix: string, query: MetricsQuery) {
  const body = asRecord(
    await httpFor(context, {
      ...bearerOrBasic(context.connection.credential),
      ...grafanaOrg(context),
    }).getJson(`${prefix}/api/v1/query_exemplars`, {
      query: {
        query: query.query,
        start: seconds(query.window.start),
        end: seconds(query.window.end),
      },
    })
  );
  if (body.status !== 'success')
    throw new ConnectorError('INVALID_RESPONSE', 'Exemplar query was not accepted');
  return asArray(body.data)
    .slice(0, 8)
    .flatMap(entry =>
      asArray(asRecord(entry).exemplars)
        .slice(0, 8)
        .flatMap(item => {
          const exemplar = asRecord(item);
          const labels = asRecord(exemplar.labels);
          const traceId = labels.trace_id ?? labels.traceID ?? labels.traceId;
          const at = Number(exemplar.timestamp) * 1000;
          return typeof traceId === 'string' &&
            /^(?:[0-9a-f]{16}|[0-9a-f]{32})$/i.test(traceId) &&
            Number.isFinite(at) &&
            at >= query.window.start.getTime() &&
            at <= query.window.end.getTime()
            ? [{ traceId, at }]
            : [];
        })
    )
    .slice(0, 3);
}

export const prometheusAdapter: ConnectorAdapter = {
  async test(context) {
    await httpFor(context, bearerOrBasic(context.connection.credential)).getJson(
      '/api/v1/status/buildinfo'
    );
  },
  metrics: (context, query) => promRange(context, '', query),
  series: (context, query) => promSeries(context, '', query),
  exemplars: (context, query) => promExemplars(context, '', query),
  metricNames: (context, namePrefix) => metricNames(context, '', namePrefix),
  labelValues: (context, metric, label) => promLabelValues(context, '', label, metric),
  services: context => promLabelValues(context, '', 'job', 'up'),
};

export const lokiAdapter: ConnectorAdapter = {
  async test(context) {
    await httpFor(context, bearerOrBasic(context.connection.credential)).getJson(
      '/loki/api/v1/labels'
    );
  },
  logs: (context, query) => lokiRange(context, '', query),
  async services(context) {
    const body = asRecord(
      await httpFor(context, bearerOrBasic(context.connection.credential)).getJson(
        '/loki/api/v1/label/service_name/values'
      )
    );
    return uniqueNames(asArray(body.data));
  },
};

export const tempoAdapter: ConnectorAdapter = {
  async test(context) {
    await httpFor(context, bearerOrBasic(context.connection.credential)).getText('/api/echo');
  },
  traces: tempoTraces,
  async services(context) {
    const body = asRecord(
      await httpFor(context, bearerOrBasic(context.connection.credential)).getJson(
        '/api/v2/search/tag/resource.service.name/values'
      )
    );
    return uniqueNames(asArray(body.tagValues).map(item => asRecord(item).value));
  },
};

const proxy = (context: AdapterContext) =>
  `/api/datasources/proxy/uid/${encodeURIComponent(context.connection.project ?? '')}`;

/** The saved UID is one data source, never all signals behind the Grafana server. */
export async function grafanaDataSourceType(context: AdapterContext): Promise<string> {
  const source = asRecord(
    await httpFor(context, {
      ...bearerOrBasic(context.connection.credential),
      ...grafanaOrg(context),
    }).getJson(`/api/datasources/uid/${encodeURIComponent(context.connection.project ?? '')}`)
  );
  return typeof source.type === 'string' ? source.type : 'unknown';
}

export const grafanaAdapter: ConnectorAdapter = {
  async test(context) {
    await httpFor(context, {
      ...bearerOrBasic(context.connection.credential),
      ...grafanaOrg(context),
    }).getJson(`/api/datasources/uid/${encodeURIComponent(context.connection.project ?? '')}`);
  },
  metrics: (context, query) => promRange(context, proxy(context), query),
  series: (context, query) => promSeries(context, proxy(context), query),
  exemplars: (context, query) => promExemplars(context, proxy(context), query),
  logs: (context, query) => lokiRange(context, proxy(context), query),
  metricNames: (context, namePrefix) => metricNames(context, proxy(context), namePrefix),
  labelValues: (context, metric, label) => promLabelValues(context, proxy(context), label, metric),
  services: context => promLabelValues(context, proxy(context), 'job', 'up'),
};
