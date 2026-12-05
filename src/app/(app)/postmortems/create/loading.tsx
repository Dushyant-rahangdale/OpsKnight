import { DetailPageSkeleton } from '@/components/patterns';

export default function CreatePostmortemLoading() {
  return <DetailPageSkeleton label="Loading postmortem editor" stats={0} tabs={0} />;
}
