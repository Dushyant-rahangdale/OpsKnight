import { SettingsPageSkeleton } from '@/components/patterns';

export default function ChatOpsIntegrationsLoading() {
  return <SettingsPageSkeleton label="Loading ChatOps integrations" variant="cards" rows={3} />;
}
