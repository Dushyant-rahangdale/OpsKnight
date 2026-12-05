import { SettingsPageSkeleton } from '@/components/patterns';

export default function AccessRequestsLoading() {
  return <SettingsPageSkeleton label="Loading access requests" sections={2} statsCount={2} />;
}
