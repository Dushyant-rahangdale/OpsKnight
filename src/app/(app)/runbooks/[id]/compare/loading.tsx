import { DetailPageSkeleton } from '@/components/patterns';

export default function RunbookCompareLoading() {
  return <DetailPageSkeleton label="Loading version comparison" stats={0} tabs={2} />;
}
