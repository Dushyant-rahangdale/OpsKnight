import { SettingsPageSkeleton } from '@/components/patterns';

export default function NewBusinessServiceLoading() {
  return (
    <SettingsPageSkeleton label="Loading business service studio" variant="form" sections={2} />
  );
}
