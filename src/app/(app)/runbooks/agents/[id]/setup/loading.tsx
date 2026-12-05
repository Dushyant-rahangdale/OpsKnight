import { DetailPageSkeleton } from '@/components/patterns';

export default function AgentSetupLoading() {
  return <DetailPageSkeleton label="Loading agent setup" stats={2} tabs={2} />;
}
