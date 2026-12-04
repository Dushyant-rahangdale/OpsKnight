import { ListPageSkeleton } from '@/components/patterns';

export default function ReportSchedulesLoading() {
  return (
    <ListPageSkeleton label="Loading scheduled reports" stats={2} actions chips={2} columns={4} />
  );
}
