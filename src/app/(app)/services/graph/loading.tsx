import { DetailPageSkeleton } from '@/components/patterns';

export default function ServiceGraphLoading() {
  return <DetailPageSkeleton label="Loading service dependency graph" stats={3} tabs={2} />;
}
