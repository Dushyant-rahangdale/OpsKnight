import { ListPageSkeleton } from '@/components/patterns';

export default function DashboardsLoading() {
  return <ListPageSkeleton label="Loading dashboards" stats={2} actions chips={3} columns={4} />;
}
