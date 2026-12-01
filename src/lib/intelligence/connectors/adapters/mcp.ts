import { ConnectorError } from '../http';
import {
  asArray,
  asRecord,
  bearerOrBasic,
  httpFor,
  type AdapterContext,
  type ConnectorAdapter,
} from './types';

/**
 * The MCP bridge: read-only tools on a remote MCP server (a vendor's or your own) over Streamable HTTP. The base
 * URL is the server's MCP endpoint, the secret a service token (sent as a bearer token), and `project` the
 * comma-separated allowlist of tool names: nothing else is ever called. Every call is a fresh, bounded
 * initialize + tools/call through the guarded fetch; answers may be JSON or one SSE event.
 */
const PROTOCOL = '2025-06-18';
const TOOL_NAME = /^[A-Za-z0-9_.-]{1,64}$/;
const MAX_TEXT = 8_000;

export function mcpAllowlist(project: string | null): string[] {
  return (project ?? '')
    .split(',')
    .map(name => name.trim())
    .filter(name => TOOL_NAME.test(name))
    .slice(0, 50);
}

/** The JSON-RPC message in an answer: plain JSON, or the `data:` lines of the first SSE event. */
export function readRpc(text: string, contentType: string): Record<string, unknown> {
  let body = text;
  if (/text\/event-stream/i.test(contentType)) {
    const data = text
      .split(/\r?\n\r?\n/)
      .map(event =>
        event
          .split(/\r?\n/)
          .filter(line => line.startsWith('data:'))
          .map(line => line.slice(5).trimStart())
          .join('\n')
      )
      .find(Boolean);
    body = data ?? '';
  }
  try {
    return asRecord(JSON.parse(body));
  } catch {
    throw new ConnectorError('INVALID_RESPONSE', 'The MCP server returned unreadable data');
  }
}

async function rpc(
  context: AdapterContext,
  method: string,
  params: Record<string, unknown>,
  session?: string
): Promise<{ result: Record<string, unknown>; session?: string }> {
  const answer = await httpFor(context, {
    ...bearerOrBasic(context.connection.credential),
    accept: 'application/json, text/event-stream',
    'mcp-protocol-version': PROTOCOL,
    ...(session ? { 'mcp-session-id': session } : {}),
  }).postRaw(
    '',
    { jsonrpc: '2.0', id: method === 'initialize' ? 1 : 2, method, params },
    { responseHeaders: ['mcp-session-id'] }
  );
  const message = readRpc(answer.text, answer.contentType);
  if (message.error)
    throw new ConnectorError(
      'HTTP_ERROR',
      `The MCP server refused ${method}: ${String(asRecord(message.error).message ?? 'error').slice(0, 200)}`
    );
  return {
    result: asRecord(message.result),
    session: answer.headers['mcp-session-id'] ?? session,
  };
}

async function initialize(context: AdapterContext): Promise<string | undefined> {
  const started = await rpc(context, 'initialize', {
    protocolVersion: PROTOCOL,
    capabilities: {},
    clientInfo: { name: 'opsknight-squire', version: '1' },
  });
  return started.session;
}

export const mcpAdapter: ConnectorAdapter = {
  async test(context) {
    if (!mcpAllowlist(context.connection.project).length)
      throw new ConnectorError('UNSUPPORTED', 'List the allowed tool names on the connection');
    const session = await initialize(context);
    await rpc(context, 'tools/list', {}, session);
  },

  async mcp(context, query) {
    if (!mcpAllowlist(context.connection.project).includes(query.tool))
      throw new ConnectorError('UNSUPPORTED', 'This tool is not allowed on the connection');
    const session = await initialize(context);
    const { result } = await rpc(
      context,
      'tools/call',
      { name: query.tool, arguments: query.arguments },
      session
    );
    const text = asArray(result.content)
      .map(item => asRecord(item))
      .filter(item => item.type === 'text' && typeof item.text === 'string')
      .map(item => item.text as string)
      .join('\n')
      .slice(0, MAX_TEXT);
    return {
      kind: 'mcp',
      tool: query.tool,
      isError: Boolean(result.isError),
      text: text || JSON.stringify(result.structuredContent ?? {}).slice(0, MAX_TEXT),
    };
  },
};
