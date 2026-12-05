import { DashboardPageSkeleton } from '@/components/patterns';

export default function ServiceIntelligenceLoading() {
  return <DashboardPageSkeleton label="Loading service intelligence" stats={4} panels={4} />;
}
