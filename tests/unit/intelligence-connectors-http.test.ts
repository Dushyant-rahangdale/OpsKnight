// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  ConnectorError,
  createConnectorHttp,
  retryAfterMs,
  vendorMessage,
} from '@/lib/intelligence/connectors/http';
import { connectorErrorMessage } from '@/lib/intelligence/squire/tools-observability';

const respond =
  (status: number, body: string, headers: Record<string, string> = {}) =>
  async () =>
    new Response(body, { status, headers });

async function failure(
  status: number,
  body: string,
  headers: Record<string, string> = {}
): Promise<ConnectorError> {
  const http = createConnectorHttp({
    baseUrl: 'https://api.example.com',
    fetch: respond(status, body, headers),
    timeoutMs: 1_000,
  });
  const error = await http.getJson('/x').catch((caught: unknown) => caught);
  expect(error).toBeInstanceOf(ConnectorError);
  return error as ConnectorError;
}

describe('connector HTTP errors', () => {
  it("keeps the vendor's own error text, redacted", async () => {
    expect(vendorMessage('{"error":"parse error at char 12: unexpected }"}')).toBe(
      'parse error at char 12: unexpected }'
    );
    expect(vendorMessage('{"__type":"com.amazonaws#ResourceNotFoundException"}')).toBe(
      'com.amazonaws#ResourceNotFoundException'
    );
    expect(
      vendorMessage(
        '{"error":{"message":"Bad request","innererror":{"message":"Failed to resolve table AppRequests"}}}'
      )
    ).toBe('Failed to resolve table AppRequests');
    expect(
      vendorMessage('{"error":{"type":"index_not_found_exception","reason":"no such index"}}')
    ).toBe('index_not_found_exception: no such index');
    expect(vendorMessage('{"errors":[{"message":"NRQL syntax error"}]}')).toBe('NRQL syntax error');
    expect(vendorMessage('<html>502</html>')).toBeUndefined();
    const error = await failure(400, '{"error":"bad_data: invalid parameter query"}');
    expect(error.status).toBe(400);
    expect(error.extra.detail).toBe('bad_data: invalid parameter query');
    // The generic message never carries vendor text; only `extra.detail` does.
    expect(error.message).not.toContain('bad_data');
  });

  it('treats GitHub 403 rate limits and AWS throttling as 429 and keeps the wait', async () => {
    const now = Date.now();
    const github = await failure(403, '{"message":"API rate limit exceeded"}', {
      'x-ratelimit-remaining': '0',
      'x-ratelimit-reset': String(Math.floor(now / 1000) + 120),
    });
    expect(github.status).toBe(429);
    expect(github.extra.retryAfterMs).toBeGreaterThan(100_000);
    const secondary = await failure(403, '{"message":"You have exceeded a secondary rate limit"}', {
      'retry-after': '60',
    });
    expect(secondary.status).toBe(429);
    expect(secondary.extra.retryAfterMs).toBe(60_000);
    const aws = await failure(400, '{"__type":"ThrottlingException","message":"Rate exceeded"}');
    expect(aws.status).toBe(429);
    // A plain refusal stays a refusal.
    const refused = await failure(403, '{"message":"Resource not accessible by integration"}');
    expect(refused.status).toBe(403);
  });

  it('reads Retry-After as seconds or a date, and reset headers as epoch or seconds', () => {
    const now = 1_800_000_000_000;
    expect(retryAfterMs(new Headers({ 'retry-after': '30' }), now)).toBe(30_000);
    expect(
      retryAfterMs(new Headers({ 'retry-after': new Date(now + 45_000).toUTCString() }), now)
    ).toBe(45_000);
    expect(retryAfterMs(new Headers({ 'x-ratelimit-reset': '30' }), now)).toBe(30_000);
    expect(retryAfterMs(new Headers({ 'x-ratelimit-reset': String(now / 1000 + 90) }), now)).toBe(
      90_000
    );
    expect(retryAfterMs(new Headers({ 'retry-after': '99999' }), now)).toBe(15 * 60_000);
    expect(retryAfterMs(new Headers(), now)).toBeUndefined();
  });

  it('tells the model what went wrong by status, not "check the query syntax" for everything', () => {
    const say = (status: number, extra = {}) =>
      connectorErrorMessage(new ConnectorError('HTTP_ERROR', 'x', status, extra));
    expect(say(403)).toMatch(/refused the credential/);
    expect(say(404)).toMatch(/Not found/);
    expect(say(429, { retryAfterMs: 30_000 })).toMatch(/rate limiting.*Retry in about 30 s/);
    expect(say(400, { detail: 'parse error' })).toMatch(/rejected the query.*parse error/);
    expect(
      connectorErrorMessage(
        new ConnectorError('UNSUPPORTED', 'A service=<name> filter is required')
      )
    ).toBe('A service=<name> filter is required');
  });
});
