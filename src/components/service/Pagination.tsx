'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import TablePaginationFooter from '@/components/ui/TablePaginationFooter';

type PaginationProps = {
  currentPage: number;
  totalPages: number;
  totalItems: number;
  itemsPerPage: number;
  itemLabel?: string;
  keyboardHint?: string;
};

export default function Pagination({
  currentPage,
  totalPages: _totalPages,
  totalItems,
  itemsPerPage,
  itemLabel = 'service',
  keyboardHint,
}: PaginationProps) {
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const buildPageUrl = (page: number) => {
    const params = new URLSearchParams(searchParams.toString());
    if (page > 1) {
      params.set('page', page.toString());
    } else {
      params.delete('page');
    }
    const query = params.toString();
    return query ? `${pathname}?${query}` : pathname;
  };

  return (
    <nav aria-label={`${itemLabel} pages`}>
      <TablePaginationFooter
        page={currentPage}
        pageSize={itemsPerPage}
        totalCount={totalItems}
        itemLabel={itemLabel}
        pageHref={buildPageUrl}
        keyboardHint={keyboardHint}
      />
    </nav>
  );
}
