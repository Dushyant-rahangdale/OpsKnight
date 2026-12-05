import { DashboardPageSkeleton } from '@/components/patterns';

export default function InsightsLoading() {
  return <DashboardPageSkeleton label="Loading insights" stats={4} panels={4} />;
}
