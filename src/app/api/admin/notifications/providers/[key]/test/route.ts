import { NextRequest } from 'next/server';
import { testNotificationProvider } from '@/app/(app)/settings/system/actions';
import { jsonError, jsonOk } from '@/lib/api-response';
import { assertAdmin } from '@/lib/rbac';

export const dynamic = 'force-dynamic';

export async function POST(_request: NextRequest, context: { params: Promise<{ key: string }> }) {
  try {
    // Checked here too so a signed-out or non-admin caller gets 401/403, not a 500.
    await assertAdmin();
    const { key } = await context.params;
    const result = await testNotificationProvider(key);
    return jsonOk(result, 200, { 'Cache-Control': 'no-store' });
  } catch (error) {
    // Typed errors keep their status; anything unexpected becomes a safe INTERNAL_ERROR.
    return jsonError(error);
  }
}
