import Link from 'next/link';
import { AlertTriangle, CheckCircle2, MailX } from 'lucide-react';
import { StatusNoticeShell } from '@/components/status-pages/StatusNoticeShell';
import { Button } from '@/components/ui/shadcn/button';
import { logger } from '@/lib/logger';
import { getStatusPagePublicUrl } from '@/lib/status-page-url';
import { statusPageSlugMatches } from '@/lib/status-page-resolver';
import { findUnsubscribeSubscription } from '@/lib/status-pages/subscription-tokens';

export const dynamic = 'force-dynamic';

export default async function UnsubscribePage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams?: Promise<{ done?: string }>;
}) {
  const { token } = await params;
  return renderUnsubscribePage(token, await searchParams);
}

export async function renderUnsubscribePage(
  token: string,
  searchParams?: { done?: string },
  expectedSlug?: string
) {
  const { done } = searchParams ?? {};
  let status: 'invalid' | 'already_unsubscribed' | 'confirm' | 'success' | 'error' = 'error';
  let subscription = null;

  try {
    const sub = await findUnsubscribeSubscription(token);

    if (!sub || !statusPageSlugMatches(sub.statusPage.slug, expectedSlug)) {
      status = 'invalid';
    } else if (done === '1' && sub.unsubscribedAt) {
      status = 'success';
      subscription = sub;
    } else if (sub.unsubscribedAt) {
      status = 'already_unsubscribed';
      subscription = sub;
    } else {
      status = done === '1' ? 'success' : 'confirm';
      subscription = sub;
    }
  } catch (error) {
    logger.error('Unsubscribe error', { component: 'status-unsubscribe-page', error });
    status = 'error';
  }

  if (status === 'invalid') {
    return (
      <StatusNoticeShell
        icon={<AlertTriangle className="h-6 w-6 text-amber-500" aria-hidden="true" />}
        title="Invalid Unsubscribe Link"
        description="This unsubscribe link is invalid or has expired."
      />
    );
  }

  if (status === 'already_unsubscribed' && subscription) {
    return (
      <StatusNoticeShell
        icon={<CheckCircle2 className="h-6 w-6 text-status-ok" aria-hidden="true" />}
        title="Already Unsubscribed"
        description={`You have already unsubscribed from ${subscription.statusPage.name} status updates.`}
      />
    );
  }

  if (status === 'confirm' && subscription) {
    return (
      <StatusNoticeShell
        icon={<MailX className="h-6 w-6 text-muted-foreground" aria-hidden="true" />}
        title="Unsubscribe from status updates?"
        description={`Confirm that you no longer want updates from ${subscription.statusPage.name}.`}
      >
        <form method="POST" action="/api/status/subscriptions/unsubscribe">
          <input type="hidden" name="token" value={token} />
          {expectedSlug && <input type="hidden" name="expectedSlug" value={expectedSlug} />}
          <Button type="submit" variant="destructive" className="w-full">
            Confirm unsubscribe
          </Button>
        </form>
      </StatusNoticeShell>
    );
  }

  if (status === 'success' && subscription) {
    return (
      <StatusNoticeShell
        icon={<CheckCircle2 className="h-6 w-6 text-status-ok" aria-hidden="true" />}
        title="Successfully Unsubscribed"
        description={`You have been unsubscribed from ${subscription.statusPage.name} status updates. You will no longer receive email notifications.`}
      >
        <Button asChild className="w-full">
          <Link href={getStatusPagePublicUrl(subscription.statusPage)}>View Status Page</Link>
        </Button>
      </StatusNoticeShell>
    );
  }

  // Error case
  return (
    <StatusNoticeShell
      icon={<AlertTriangle className="h-6 w-6 text-destructive" aria-hidden="true" />}
      title="Error"
      description="An error occurred while processing your unsubscribe request."
    />
  );
}
