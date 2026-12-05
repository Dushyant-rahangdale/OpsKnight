import { SettingsPageSkeleton } from '@/components/patterns';

export default function AccessAdminLoading() {
  return <SettingsPageSkeleton label="Loading access management" sections={3} statsCount={4} />;
}
