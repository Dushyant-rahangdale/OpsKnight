import { NextRequest, NextResponse } from 'next/server';
import { authenticateApiKey } from '@/lib/api-auth';
import { jsonOk } from '@/lib/api-response';
import { getClientIp } from '@/lib/client-ip';
import { isFailedAuthAdmissionBlocked, recordFailedAuthAttempt } from '@/lib/api-v2/rate-limit';

function detectAuthMethod(req: NextRequest): string {
  const authHeader = req.headers.get('authorization') || '';
  if (authHeader.toLowerCase().startsWith('bearer ')) return 'Bearer';
  if (authHeader.toLowerCase().startsWith('api-key ')) return 'API-Key';
  if (req.headers.get('x-api-key')) return 'X-API-Key';
  return 'None';
}

// Deliberately no CORS headers: this is a same-origin check for the settings quickstart (and
// curl), and a wildcard origin would let any web page test stolen keys from a victim's browser.

/**
 * Shares the v2 per-address failed-authentication budget, so the endpoint cannot be used as an
 * unthrottled key-validity oracle. Returns a 429 response when the address is over budget.
 */
async function authenticateWithBudget(req: NextRequest) {
  const clientIp = getClientIp(req);
  if (detectAuthMethod(req) !== 'None' && (await isFailedAuthAdmissionBlocked(clientIp))) {
    return {
      throttled: NextResponse.json(
        { status: 'throttled', authenticated: false, message: 'Too many failed attempts.' },
        { status: 429, headers: { 'Retry-After': '60' } }
      ),
    };
  }
  const apiKey = await authenticateApiKey(req);
  if (!apiKey && detectAuthMethod(req) !== 'None') await recordFailedAuthAttempt(clientIp);
  return { apiKey };
}

export async function GET(req: NextRequest) {
  const authMethod = detectAuthMethod(req);
  const { apiKey, throttled } = await authenticateWithBudget(req);
  if (throttled) return throttled;

  if (!apiKey) {
    return jsonOk(
      {
        status: 'unauthenticated',
        authenticated: false,
        message: 'No valid API key provided. Pass your key in Authorization: Bearer <TOKEN> or X-API-Key: <TOKEN>.',
        detectedAuthMethod: authMethod,
        supportedHeaders: [
          'Authorization: Bearer <TOKEN>',
          'X-API-Key: <TOKEN>',
        ],
        documentation: '/settings/api-keys?tab=explorer',
        timestamp: new Date().toISOString(),
      },
      200
    );
  }

  return jsonOk(
    {
      status: 'success',
      authenticated: true,
      message: 'API Key verified successfully. Your programmatic connection to OpsKnight is working.',
      authMethod,
      key: {
        id: apiKey.id,
        name: apiKey.name,
        prefix: apiKey.prefix,
        scopes: apiKey.scopes,
      },
      timestamp: new Date().toISOString(),
      server: 'OpsKnight Enterprise REST Engine',
    },
    200
  );
}

export async function POST(req: NextRequest) {
  const authMethod = detectAuthMethod(req);
  const { apiKey, throttled } = await authenticateWithBudget(req);
  if (throttled) return throttled;

  let body: unknown = null;
  try {
    body = await req.json();
  } catch {
    // Body is optional for sample ping
    body = null;
  }

  if (!apiKey) {
    return jsonOk(
      {
        status: 'unauthenticated',
        authenticated: false,
        message: 'API key authentication required for POST /api/sample. Provide Bearer or X-API-Key credentials.',
        detectedAuthMethod: authMethod,
        timestamp: new Date().toISOString(),
      },
      401
    );
  }

  return jsonOk(
    {
      status: 'success',
      authenticated: true,
      message: 'Sample request payload received and validated successfully.',
      authMethod,
      key: {
        id: apiKey.id,
        name: apiKey.name,
        prefix: apiKey.prefix,
        scopes: apiKey.scopes,
      },
      echo: body,
      timestamp: new Date().toISOString(),
    },
    200
  );
}
