import { SettingsPageSkeleton } from '@/components/patterns';

export default function EditBusinessServiceLoading() {
  return (
    <SettingsPageSkeleton label="Loading business service editor" variant="form" sections={2} />
  );
}
