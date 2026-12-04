import Ajv from 'ajv';
import Ajv2020 from 'ajv/dist/2020';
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

/**
 * The JSON-RPC response in an answer: plain JSON, or the SSE event that answers `id`. A server may stream
 * notifications (progress, logs) before the response, so the first event is not necessarily the answer.
 */
export function readRpc(text: string, contentType: string, id?: number): Record<string, unknown> {
  const parse = (body: string): Record<string, unknown> | null => {
    try {
      return asRecord(JSON.parse(body));
    } catch {
      return null;
    }
  };
  if (!/text\/event-stream/i.test(contentType)) {
    const message = parse(text);
    if (!message)
      throw new ConnectorError('INVALID_RESPONSE', 'The MCP server returned unreadable data');
    return message;
  }
  const messages = text
    .split(/\r?\n\r?\n/)
    .map(event =>
      event
        .split(/\r?\n/)
        .filter(line => line.startsWith('data:'))
        .map(line => line.slice(5).trimStart())
        .join('\n')
    )
    .filter(Boolean)
    .map(parse)
    .filter((message): message is Record<string, unknown> => message !== null);
  const answer =
    messages.find(message => id !== undefined && message.id === id) ??
    messages.find(message => 'result' in message || 'error' in message);
  if (!answer)
    throw new ConnectorError('INVALID_RESPONSE', 'The MCP server returned unreadable data');
  return answer;
}

async function rpc(
  context: AdapterContext,
  method: string,
  params: Record<string, unknown>,
  session?: Session
): Promise<{ result: Record<string, unknown>; session?: string }> {
  const id = method === 'initialize' ? 1 : 2;
  const answer = await post(context, { jsonrpc: '2.0', id, method, params }, session);
  const message = readRpc(answer.text, answer.contentType, id);
  if (message.error)
    throw new ConnectorError(
      'HTTP_ERROR',
      `The MCP server refused ${method}: ${String(asRecord(message.error).message ?? 'error').slice(0, 200)}`
    );
  return {
    result: asRecord(message.result),
    session: answer.headers['mcp-session-id'] ?? session?.id,
  };
}

interface Session {
  id?: string;
  /** The version the server agreed to in initialize; sent on every later request. */
  version: string;
}

function post(context: AdapterContext, message: Record<string, unknown>, session?: Session) {
  return httpFor(context, {
    ...bearerOrBasic(context.connection.credential),
    accept: 'application/json, text/event-stream',
    'mcp-protocol-version': session?.version ?? PROTOCOL,
    ...(session?.id ? { 'mcp-session-id': session.id } : {}),
  }).postRaw('', message, { responseHeaders: ['mcp-session-id'] });
}

/** initialize, then the required notifications/initialized; strict servers refuse calls without it. */
async function initialize(context: AdapterContext): Promise<Session> {
  const started = await rpc(context, 'initialize', {
    protocolVersion: PROTOCOL,
    capabilities: {},
    clientInfo: { name: 'opsknight-squire', version: '1' },
  });
  const version =
    typeof started.result.protocolVersion === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(started.result.protocolVersion)
      ? started.result.protocolVersion
      : PROTOCOL;
  const session = { id: started.session, version };
  await post(context, { jsonrpc: '2.0', method: 'notifications/initialized' }, session);
  return session;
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
    let tool: Record<string, unknown> | undefined;
    let cursor: string | undefined;
    for (let page = 0; page < 3; page += 1) {
      const listed = await rpc(context, 'tools/list', cursor ? { cursor } : {}, session);
      tool = asArray(listed.result.tools)
        .map(asRecord)
        .find(tool => tool.name === query.tool);
      if (tool) break;
      const next = listed.result.nextCursor;
      if (typeof next !== 'string' || !next || next.length > 1024 || next === cursor) break;
      cursor = next;
    }
    if (!tool || !tool.inputSchema || typeof tool.inputSchema !== 'object')
      throw new ConnectorError(
        'UNSUPPORTED',
        'The allowlisted tool or its declared input schema is missing'
      );
    try {
      if (JSON.stringify(tool.inputSchema).length > 64_000) throw new Error('schema too large');
      const Validator =
        asRecord(tool.inputSchema).$schema === 'https://json-schema.org/draft/2020-12/schema'
          ? Ajv2020
          : Ajv;
      const validate = new Validator({
        strict: false,
        allErrors: false,
        validateFormats: false,
      }).compile(tool.inputSchema);
      if (!validate(query.arguments)) throw new Error('arguments');
    } catch {
      throw new ConnectorError(
        'UNSUPPORTED',
        'Recipe arguments do not match the declared tool schema'
      );
    }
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
      ...(result.structuredContent && JSON.stringify(result.structuredContent).length <= MAX_TEXT
        ? { structuredContent: result.structuredContent }
        : {}),
      // Nothing returned is empty, not "{}".
      text:
        text ||
        (result.structuredContent
          ? JSON.stringify(result.structuredContent).slice(0, MAX_TEXT)
          : ''),
    };
  },
};
