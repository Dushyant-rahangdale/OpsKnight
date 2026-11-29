import { NextRequest } from 'next/server';
import { assertAdmin, getCurrentUser } from '@/lib/rbac';
import { jsonError, jsonOk } from '@/lib/api-response';
import { AppError, isAppError } from '@/lib/errors';
import { saveMicrosoftTeamsConfig } from '@/app/(app)/settings/integrations/microsoft-teams/actions';

export async function POST(request: NextRequest) {
  try {
    await assertAdmin();
    const formData = await request.formData();
    const result = await saveMicrosoftTeamsConfig(formData);
    if (result?.error) {
      return jsonError(new AppError({ code: 'VALIDATION_FAILED', userMessage: result.error }));
    }
    return jsonOk({ success: true });
  } catch (error) {
    if (isAppError(error)) return jsonError(error);
    return jsonError('Failed to save Microsoft Teams configuration', 500);
  }
}

export async function DELETE(request: NextRequest) {
  try {
    await assertAdmin();
    const user = await getCurrentUser();
    // Disconnect is undoable for 7 days (PUT restores it); `permanent=1` removes it now.
    const permanent = new URL(request.url).searchParams.get('permanent') === '1';
    const { disconnectMicrosoftTeamsIntegration } = await import('@/lib/microsoft-teams/lifecycle');
    await disconnectMicrosoftTeamsIntegration(user.id, { deleteConfig: permanent });
    return jsonOk({ success: true, restorable: !permanent });
  } catch (error) {
    if (isAppError(error)) return jsonError(error);
    return jsonError('Failed to delete Microsoft Teams configuration', 500);
  }
}

/** Undo a disconnect within the restore window. */
export async function PUT(_request: NextRequest) {
  try {
    await assertAdmin();
    const user = await getCurrentUser();
    const { restoreMicrosoftTeamsIntegration } = await import('@/lib/microsoft-teams/lifecycle');
    if (!(await restoreMicrosoftTeamsIntegration(user.id))) {
      return jsonError(
        new AppError({
          code: 'VALIDATION_FAILED',
          userMessage:
            'Nothing to restore: the undo window has ended or Teams was removed. Set it up again.',
        })
      );
    }
    return jsonOk({ success: true });
  } catch (error) {
    if (isAppError(error)) return jsonError(error);
    return jsonError('Failed to restore Microsoft Teams', 500);
  }
}
