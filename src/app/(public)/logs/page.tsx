import LogsClient from './LogsClient';
import { getServerSession } from 'next-auth';
import { getAuthOptions } from '@/lib/auth';
import { redirect } from 'next/navigation';

export const dynamic = 'force-dynamic';

export default async function PublicLogsPage() {
  const session = await getServerSession(await getAuthOptions());
  if (!session?.user || session.user.role !== 'ADMIN') {
    redirect('/');
  }

  return (
    <main className="min-h-screen bg-background p-4 text-foreground sm:p-8">
      <div className="mx-auto max-w-5xl rounded-xl border border-border bg-card p-6 shadow-xs sm:p-8">
        <header className="mb-6 flex flex-col gap-1.5 border-b border-border pb-4">
          <h1 className="text-2xl font-bold tracking-tight text-foreground">Live App Logs</h1>
          <p className="text-sm text-muted-foreground">
            Real-time, temporary log view for quick troubleshooting. Available to administrators
            only.
          </p>
        </header>
        <LogsClient />
      </div>
    </main>
  );
}
