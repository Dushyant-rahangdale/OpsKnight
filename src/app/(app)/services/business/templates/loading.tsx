import { ListPageSkeleton } from '@/components/patterns';

export default function BusinessServiceTemplatesLoading() {
  return (
    <ListPageSkeleton
      label="Loading business service templates"
      stats={0}
      actions
      chips={0}
      columns={3}
    />
  );
}
