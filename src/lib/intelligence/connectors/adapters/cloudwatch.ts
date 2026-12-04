import { createHash, createHmac } from 'node:crypto';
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
  autoStep,
  httpFor,
  seconds,
  uniqueNames,
  type AdapterContext,
  type ConnectorAdapter,
  type MetricsQuery,
} from './types';

const sha256 = (value: string) => createHash('sha256').update(value, 'utf8').digest('hex');
const hmac = (key: Buffer | string, value: string) =>
  createHmac('sha256', key).update(value, 'utf8').digest();

/**
 * AWS Signature Version 4 for the JSON protocol: the request is signed over its host, content type, target
 * and date headers and the exact body. Pure and deterministic for a given clock, so it is unit-tested.
 */
export function signAwsRequest(input: {
  method: string;
  url: URL;
  headers: Record<string, string>;
  body: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  now?: Date;
}): Record<string, string> {
  const service = input.url.hostname.split('.')[0];
  const amzDate = (input.now ?? new Date()).toISOString().replace(/[:-]|\.\d{3}/g, '');
  const date = amzDate.slice(0, 8);
  const signed: Record<string, string> = {
    'content-type': input.headers['content-type'] ?? '',
    host: input.url.host,
    'x-amz-date': amzDate,
    ...(input.headers['x-amz-target'] ? { 'x-amz-target': input.headers['x-amz-target'] } : {}),
  };
  const names = Object.keys(signed).sort();
  const query = [...input.url.searchParams.entries()]
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
    .sort()
    .join('&');
  const canonical = [
    input.method,
    input.url.pathname || '/',
    query,
    // eslint-disable-next-line security/detect-object-injection -- names are the fixed keys of `signed`
    names.map(name => `${name}:${signed[name].trim()}\n`).join(''),
    names.join(';'),
    sha256(input.body),
  ].join('\n');
  const scope = `${date}/${input.region}/${service}/aws4_request`;
  const toSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256(canonical)].join('\n');
  const key = hmac(
    hmac(hmac(hmac(`AWS4${input.secretAccessKey}`, date), input.region), service),
    'aws4_request'
  );
  const signature = createHmac('sha256', key).update(toSign, 'utf8').digest('hex');
  return {
    'x-amz-date': amzDate,
    authorization: `AWS4-HMAC-SHA256 Credential=${input.accessKeyId}/${scope}, SignedHeaders=${names.join(';')}, Signature=${signature}`,
  };
}

function client(context: AdapterContext) {
  const { region, credential } = context.connection;
  if (!region || !credential.secret || !credential.secondary)
    throw new ConnectorError('UNSUPPORTED', 'CloudWatch needs a region and access keys');
  return httpFor(
    context,
    {},
    {
      sign: request =>
        signAwsRequest({
          ...request,
          region,
          accessKeyId: credential.secondary!,
          secretAccessKey: credential.secret!,
        }),
    }
  );
}

/** AWS endpoints: China regions live under amazonaws.com.cn. */
export const awsHost = (service: string, region: string) =>
  `https://${service}.${region}.${region.startsWith('cn-') ? 'amazonaws.com.cn' : 'amazonaws.com'}`;
const logsUrl = (region: string) => `${awsHost('logs', region)}/`;
const xrayUrl = (region: string) => `${awsHost('xray', region)}/`;
/** GetMetricData periods: standard-resolution metrics take multiples of 60 seconds only. */
export const metricPeriod = (step: number) => Math.max(60, Math.ceil(step / 60) * 60);
/** X-Ray ids are 1-<8 hex time>-<24 hex>; an OTel 32-hex trace id maps onto that. */
export const xrayTraceId = (id: string) =>
  /^[0-9a-f]{32}$/i.test(id) ? `1-${id.slice(0, 8)}-${id.slice(8)}` : id;
const LOG_PAGES = 5;
const METRICS_TARGET = 'GraniteServiceVersion20100801';

async function cloudwatchSeries(
  context: AdapterContext,
  query: MetricsQuery
): Promise<RawSeries[]> {
  const body = await client(context).postJson(
    '/',
    {
      MetricDataQueries: [
        {
          Id: 'q1',
          Expression: query.query,
          Period: metricPeriod(autoStep(query.window, query.stepSeconds)),
        },
      ],
      StartTime: seconds(query.window.start),
      EndTime: seconds(query.window.end),
      ScanBy: 'TimestampAscending',
      MaxDatapoints: 5_000,
    },
    {
      headers: {
        'content-type': 'application/x-amz-json-1.0',
        'x-amz-target': `${METRICS_TARGET}.GetMetricData`,
      },
    }
  );
  const series = asArray(asRecord(body).MetricDataResults).map(item => {
    const result = asRecord(item);
    const timestamps = asArray(result.Timestamps);
    const values = asArray(result.Values);
    return {
      labels: { label: result.Label, id: result.Id },
      points: timestamps.flatMap((at, index) => {
        const time = typeof at === 'number' ? at * 1000 : Date.parse(String(at));
        // eslint-disable-next-line security/detect-object-injection -- index of a parallel array
        const value = Number(values[index]);
        return Number.isFinite(time) && Number.isFinite(value)
          ? [[time, value] as [number, number]]
          : [];
      }),
    };
  });
  return series;
}

export const cloudwatchAdapter: ConnectorAdapter = {
  async identity(context) {
    const region = context.connection.region;
    if (!region) throw new ConnectorError('UNSUPPORTED', 'An AWS region is required');
    const response = await client(context).postRaw('/', null, {
      absoluteUrl: `${awsHost('sts', region)}/`,
      rawBody: 'Action=GetCallerIdentity&Version=2011-06-15',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
    });
    const account = /<Account>([0-9]{12})<\/Account>/.exec(response.text)?.[1];
    if (!account)
      throw new ConnectorError('INVALID_RESPONSE', 'AWS caller account was not returned');
    return { account, region };
  },
  async test(context) {
    await client(context).postJson(
      '/',
      { Namespace: 'AWS/Usage', RecentlyActive: 'PT3H' },
      {
        headers: {
          'content-type': 'application/x-amz-json-1.0',
          'x-amz-target': `${METRICS_TARGET}.ListMetrics`,
        },
      }
    );
  },

  /** A Metrics Insights query or a metric-math SEARCH expression, through GetMetricData. */
  async metrics(context, query) {
    return summarizeSeries(query.query, query.window, await cloudwatchSeries(context, query));
  },

  series: (context, query) => cloudwatchSeries(context, query),

  /** A filter pattern over the log group saved on the connection. */
  async logs(context, query) {
    const group = context.connection.project;
    if (!group)
      throw new ConnectorError('UNSUPPORTED', 'Set the log group on the connection to search logs');
    // A partial or empty page does not end the results: follow nextToken for a few pages.
    const events: unknown[] = [];
    let nextToken: string | undefined;
    for (let page = 0; page < LOG_PAGES && events.length < query.limit; page += 1) {
      const body = asRecord(
        await client(context).postJson(
          '/',
          {
            logGroupName: group,
            filterPattern: query.query,
            startTime: query.window.start.getTime(),
            endTime: query.window.end.getTime(),
            limit: query.limit - events.length,
            ...(nextToken ? { nextToken } : {}),
          },
          {
            absoluteUrl: logsUrl(context.connection.region!),
            headers: {
              'content-type': 'application/x-amz-json-1.1',
              'x-amz-target': 'Logs_20140328.FilterLogEvents',
            },
          }
        )
      );
      events.push(...asArray(body.events));
      nextToken = typeof body.nextToken === 'string' ? body.nextToken : undefined;
      if (!nextToken) break;
    }
    const lines = events.slice(0, query.limit).map(item => {
      const event = asRecord(item);
      return {
        at: Number(event.timestamp),
        text: event.message,
        labels: { stream: event.logStreamName },
      };
    });
    return summarizeLogs(query.query, query.window, lines);
  },

  /** X-Ray trace summaries in the window; a recipe's query is an X-Ray filter expression. */
  async traces(context, query) {
    if (query.traceId) {
      // One trace by id: its segments (BatchGetTraces), each segment document as a span.
      const body = asRecord(
        await client(context).postJson(
          '',
          { TraceIds: [xrayTraceId(query.traceId)] },
          {
            absoluteUrl: `${xrayUrl(context.connection.region!)}Traces`,
            headers: { 'content-type': 'application/json' },
          }
        )
      );
      const spans: RawSpan[] = asArray(asRecord(asArray(body.Traces)[0]).Segments)
        .slice(0, 200)
        .flatMap(item => {
          let doc: Record<string, unknown>;
          try {
            doc = asRecord(JSON.parse(String(asRecord(item).Document ?? '')));
          } catch {
            return [];
          }
          const start = Number(doc.start_time) * 1_000;
          const end = Number(doc.end_time) * 1_000;
          return Number.isFinite(start)
            ? [
                {
                  traceId: query.traceId!,
                  spanId: String(doc.id ?? ''),
                  parentId: typeof doc.parent_id === 'string' ? doc.parent_id : null,
                  service: doc.name,
                  name: asRecord(asRecord(doc.http).request).url ?? doc.name,
                  startMs: start,
                  durationMs: Number.isFinite(end) ? end - start : 0,
                  error: Boolean(doc.fault || doc.error),
                },
              ]
            : [];
        });
      return summarizeTraces(query.window, spans);
    }
    const body = asRecord(
      await client(context).postJson(
        '',
        {
          StartTime: Math.floor(query.window.start.getTime() / 1_000),
          EndTime: Math.floor(query.window.end.getTime() / 1_000),
          ...(query.query ? { FilterExpression: query.query.slice(0, 1_000) } : {}),
        },
        {
          absoluteUrl: `${xrayUrl(context.connection.region!)}TraceSummaries`,
          headers: { 'content-type': 'application/json' },
        }
      )
    );
    const roots: RawSpan[] = asArray(body.TraceSummaries)
      .slice(0, 20)
      .map(item => {
        const trace = asRecord(item);
        return {
          traceId: String(trace.Id ?? ''),
          spanId: 'root',
          service: asRecord(trace.EntryPoint).Name ?? asRecord(asArray(trace.ServiceIds)[0]).Name,
          name: asRecord(trace.Http).HttpURL ?? asRecord(trace.EntryPoint).Name,
          startMs: query.window.start.getTime(),
          durationMs: Number(trace.Duration ?? 0) * 1_000,
          error: Boolean(trace.HasFault || trace.HasError),
        };
      });
    return summarizeTraces(query.window, roots);
  },

  /** Services in the X-Ray service graph of the last hour (binding suggestions). */
  async services(context) {
    const now = Date.now();
    const body = asRecord(
      await client(context).postJson(
        '',
        { StartTime: Math.floor((now - 3_600_000) / 1_000), EndTime: Math.floor(now / 1_000) },
        {
          absoluteUrl: `${xrayUrl(context.connection.region!)}ServiceGraph`,
          headers: { 'content-type': 'application/json' },
        }
      )
    );
    return uniqueNames(asArray(body.Services).map(item => asRecord(item).Name));
  },
};
