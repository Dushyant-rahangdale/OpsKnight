import { SettingsPageSkeleton } from '@/components/patterns';

export default function ServiceSettingsLoading() {
  return <SettingsPageSkeleton label="Loading service settings" variant="form" sections={2} />;
}
