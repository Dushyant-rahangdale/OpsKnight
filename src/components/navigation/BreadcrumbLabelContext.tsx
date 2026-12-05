'use client';

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { usePathname } from 'next/navigation';

type BreadcrumbLabelCtx = {
  labels: Map<string, string>;
  setLabel: (pathname: string, label: string) => void;
};

const BreadcrumbLabelContext = createContext<BreadcrumbLabelCtx | null>(null);

export function BreadcrumbLabelProvider({ children }: { children: ReactNode }) {
  const [labels, setLabels] = useState<Map<string, string>>(() => new Map());

  const setLabel = useCallback((pathname: string, label: string) => {
    setLabels(prev => {
      if (prev.get(pathname) === label) return prev;
      const next = new Map(prev);
      next.set(pathname, label);
      return next;
    });
  }, []);

  return (
    <BreadcrumbLabelContext.Provider value={{ labels, setLabel }}>
      {children}
    </BreadcrumbLabelContext.Provider>
  );
}

export function useBreadcrumbOverride(pathname: string | null): string | null {
  const ctx = useContext(BreadcrumbLabelContext);
  if (!pathname || !ctx) return null;
  return ctx.labels.get(pathname) ?? null;
}

function BreadcrumbTitleSyncInner({
  title,
  setLabel,
}: {
  title: string;
  setLabel: (pathname: string, label: string) => void;
}) {
  const pathname = usePathname();

  useEffect(() => {
    if (pathname) {
      setLabel(pathname, title);
    }
  }, [pathname, title, setLabel]);

  return null;
}

/** Registers the active page's display title so TopbarBreadcrumbs replaces raw entity IDs. */
export function BreadcrumbTitleSync({ title }: { title?: string }) {
  const ctx = useContext(BreadcrumbLabelContext);
  if (!ctx || !title) return null;
  return <BreadcrumbTitleSyncInner title={title} setLabel={ctx.setLabel} />;
}
