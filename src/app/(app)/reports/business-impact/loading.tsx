import { DashboardPageSkeleton } from '@/components/patterns';

export default function ReportsBusinessImpactLoading() {
  return <DashboardPageSkeleton label="Loading business impact" stats={4} actions panels={4} />;
}
