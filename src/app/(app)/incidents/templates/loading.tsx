import { ListPageSkeleton } from '@/components/patterns';

export default function IncidentTemplatesLoading() {
  return (
    <ListPageSkeleton label="Loading incident templates" stats={4} actions chips={3} columns={4} />
  );
}
