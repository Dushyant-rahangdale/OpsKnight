import type { Metadata } from 'next';
import { headers } from 'next/headers';
import SharedDashboardView from '@/components/reports/SharedDashboardView';
import { getClientIp } from '@/lib/client-ip';
import { checkRateLimit } from '@/lib/rate-limit';
import { resolveSharedDashboard } from '@/lib/reports/share-links';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Shared dashboard',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

function Unavailable({ message }: { message: string }) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="font-display text-xl font-semibold">Dashboard unavailable</h1>
        <p className="mt-2 text-sm text-muted-foreground">{message}</p>
      </div>
    </main>
  );
}

/** Public, token-authenticated, read-only dashboard. Every failure looks the same. */
export default async function SharedDashboardPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const rate = await checkRateLimit(
    `dashboard-share:ip:${getClientIp(await headers())}`,
    60,
    60_000
  );
  if (!rate.allowed) return <Unavailable message="Too many requests. Try again in a minute." />;
  const shared = await resolveSharedDashboard((await params).token).catch(() => null);
  if (!shared) {
    return (
      <Unavailable message="This link is invalid, has expired or was revoked. Ask the dashboard owner for a new one." />
    );
  }
  return (
    <SharedDashboardView
      name={shared.name}
      description={shared.description}
      widgets={shared.widgets}
      results={shared.results}
      hidden={shared.hidden}
    />
  );
}
