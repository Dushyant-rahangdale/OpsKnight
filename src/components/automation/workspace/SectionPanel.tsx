import type { ReactNode } from 'react';

/** Accessible section frame paired cleanly with SectionNav without repeating the tab label visually. */
export function SectionPanel({
  id,
  title,
  description,
  children,
}: {
  id: string;
  title: string;
  description: string;
  children: ReactNode;
}) {
  const headingId = `${id}-heading`;
  return (
    <section aria-labelledby={headingId} className="min-w-0 space-y-4">
      <h3 id={headingId} className="sr-only">
        {title}
      </h3>
      <p className="text-xs text-muted-foreground">{description}</p>
      <div className="min-w-0 space-y-4">{children}</div>
    </section>
  );
}
