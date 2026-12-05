import { DetailPageSkeleton } from '@/components/patterns';

export default function ServiceNotificationsLoading() {
  return <DetailPageSkeleton label="Loading service notifications" stats={0} tabs={2} />;
}
