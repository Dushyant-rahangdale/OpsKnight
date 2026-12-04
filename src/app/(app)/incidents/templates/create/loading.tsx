import { DetailPageSkeleton } from '@/components/patterns';

export default function CreateIncidentTemplateLoading() {
  return <DetailPageSkeleton label="Loading template builder" stats={0} tabs={0} />;
}
