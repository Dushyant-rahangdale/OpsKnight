import { ListPageSkeleton } from '@/components/patterns';

export default function ServiceIntegrationsLoading() {
  return (
    <ListPageSkeleton
      label="Loading service integrations"
      stats={2}
      actions
      chips={0}
      columns={4}
    />
  );
}
