import { DashboardPageSkeleton } from '@/components/patterns';

export default function DashboardWorkspaceLoading() {
  return <DashboardPageSkeleton label="Loading dashboard" stats={0} actions panels={6} />;
}
