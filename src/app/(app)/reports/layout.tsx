import { Suspense, type ReactNode } from 'react';
import ReportsNav from '@/components/reports/ReportsNav';

export default function ReportsLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <Suspense fallback={<div className="mb-5 h-10" aria-hidden />}>
        <ReportsNav />
      </Suspense>
      {children}
    </>
  );
}
