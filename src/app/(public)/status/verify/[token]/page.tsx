import { AlertTriangle, CheckCircle2, MailCheck } from 'lucide-react';
import { StatusNoticeShell } from '@/components/status-pages/StatusNoticeShell';
import { Button } from '@/components/ui/shadcn/button';
import prisma from '@/lib/prisma';
import { logger } from '@/lib/logger';
import { getStatusPagePublicUrl } from '@/lib/status-page-url';
import { statusPageSlugMatches } from '@/lib/status-page-resolver';
import { hashSubscriptionToken } from '@/lib/status-pages/subscription-tokens';

export const dynamic = 'force-dynamic';

function isVerificationExpired(subscription: {
  verificationTokenExpiresAt?: Date | null;
}): boolean {
  if (!subscription.verificationTokenExpiresAt) return false;
  return new Date(subscription.verificationTokenExpiresAt).getTime() < Date.now();
}

export default async function VerifySubscriptionPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  return renderVerifySubscriptionPage(token);
}

export async function renderVerifySubscriptionPage(token: string, expectedSlug?: string) {
  let status: 'invalid' | 'already_verified' | 'success' | 'error' = 'error';
  let subscription = null;

  try {
    const sub = await prisma.statusPageSubscription.findFirst({
      where: { verificationToken: hashSubscriptionToken(token), unsubscribedAt: null },
      include: {
        statusPage: true,
      },
    });

    if (!sub || !statusPageSlugMatches(sub.statusPage.slug, expectedSlug)) {
      status = 'invalid';
    } else if (
      isVerificationExpired(sub as unknown as { verificationTokenExpiresAt: Date | null })
    ) {
      status = 'invalid';
    } else {
      const prefs = sub.preferences as Record<string, unknown> | null;
      const hasPendingPreferenceChange =
        sub.state === 'ACTIVE' &&
        (prefs as Record<string, unknown> | null)?._pendingPreferences !== undefined;
      if (hasPendingPreferenceChange) {
        // ACTIVE subscriber with a pending preference change must be able to
        // reach the confirmation form even though verified is still true.
        status = 'success';
        subscription = sub;
      } else if (sub.verified) {
        status = 'already_verified';
        subscription = sub;
      } else {
        // GET only displays confirmation; email scanners cannot verify a subscription.
        status = 'success';
        subscription = sub;
      }
    }
  } catch (error) {
    logger.error('Verify error', { component: 'status-verify-page', error });
    status = 'error';
  }

  if (status === 'invalid') {
    return (
      <StatusNoticeShell
        icon={<AlertTriangle className="h-6 w-6 text-amber-500" aria-hidden="true" />}
        title="Invalid Verification Link"
        description="This verification link is invalid or has expired."
      />
    );
  }

  if (status === 'already_verified' && subscription) {
    return (
      <StatusNoticeShell
        icon={<CheckCircle2 className="h-6 w-6 text-status-ok" aria-hidden="true" />}
        title="Already Verified"
        description={`Your email address has already been verified for ${subscription.statusPage.name} status updates.`}
      >
        <Button asChild className="w-full">
          <a href={getStatusPagePublicUrl(subscription.statusPage)}>View Status Page</a>
        </Button>
      </StatusNoticeShell>
    );
  }

  if (status === 'success' && subscription) {
    return (
      <StatusNoticeShell
        icon={<MailCheck className="h-6 w-6 text-primary" aria-hidden="true" />}
        title="Confirm Email Subscription"
        description={`Confirm that you want to receive email notifications about incidents and status changes for ${subscription.statusPage.name}.`}
      >
        <form method="POST" action="/api/status/subscriptions/verify">
          <input type="hidden" name="token" value={token} />
          <input type="hidden" name="slug" value={expectedSlug || ''} />
          <Button type="submit" className="w-full">
            Confirm subscription
          </Button>
        </form>
        <Button asChild variant="outline" className="w-full">
          <a href={getStatusPagePublicUrl(subscription.statusPage)}>View Status Page</a>
        </Button>
      </StatusNoticeShell>
    );
  }

  // Error case
  return (
    <StatusNoticeShell
      icon={<AlertTriangle className="h-6 w-6 text-destructive" aria-hidden="true" />}
      title="Error"
      description="An error occurred while processing your verification request."
    />
  );
}
