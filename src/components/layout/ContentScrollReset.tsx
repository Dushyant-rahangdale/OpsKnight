'use client';

import { useEffect, useRef } from 'react';
import { usePathname } from 'next/navigation';

// Last scroll position per path, so Back/Forward returns where the user was.
const positions = new Map<string, number>();

export default function ContentScrollReset() {
  const pathname = usePathname();
  const historyNavigation = useRef(false);

  useEffect(() => {
    const onPopState = () => {
      historyNavigation.current = true;
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    const contentShell = document.querySelector<HTMLElement>('.content-shell');
    if (!contentShell) return;

    if (historyNavigation.current) {
      historyNavigation.current = false;
      contentShell.scrollTop = positions.get(pathname) ?? 0;
    } else if (!window.location.hash) {
      // An in-page hash anchor (e.g. #section-id) keeps the browser's own scroll handling.
      contentShell.scrollTop = 0;
    }

    const remember = () => positions.set(pathname, contentShell.scrollTop);
    contentShell.addEventListener('scroll', remember, { passive: true });
    return () => contentShell.removeEventListener('scroll', remember);
  }, [pathname]);

  return null;
}
