'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import TablePaginationFooter from '@/components/ui/TablePaginationFooter';

type PaginationProps = {
  currentPage: number;
  totalPages: number;
  totalItems: number;
  itemsPerPage: number;
  /** Singular noun for the footer, e.g. "postmortem". */
  itemLabel?: string;
};

export default function Pagination({
  currentPage,
  totalPages: _totalPages,
  totalItems,
  itemsPerPage,
  itemLabel = 'incident',
}: PaginationProps) {
  const searchParams = useSearchParams();
  const pathname = usePathname();

  const buildPageUrl = (page: number) => {
    const params = new URLSearchParams();
    searchParams.forEach((value, key) => {
      if (key !== 'page') {
        params.append(key, value);
      }
    });
    if (page > 1) {
      params.append('page', page.toString());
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
      />
    </nav>
  );
}
