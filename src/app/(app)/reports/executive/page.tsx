import { redirect } from 'next/navigation';
import { requirePageAccess } from '@/lib/access/server';

const TEMPLATE_MOVES: Record<string, string> = {
  'executive-summary': 'executive-overview',
  'sre-operations': 'operations',
  'sla-performance': 'sla-slo',
  'team-performance': 'oncall-health',
  minimal: 'executive-overview',
};

/** Old executive dashboard links: templates and the default view moved to /reports/dashboards. */
export default async function ExecutiveRedirect({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requirePageAccess('/reports/executive');
  const raw = (await searchParams) ?? {};
  const template = typeof raw.template === 'string' ? raw.template : null;
  const moved =
    template && Object.prototype.hasOwnProperty.call(TEMPLATE_MOVES, template)
      ? // eslint-disable-next-line security/detect-object-injection -- own-property checked above
        TEMPLATE_MOVES[template]
      : null;
  redirect(moved ? `/reports/dashboards/templates/${moved}` : '/reports/dashboards');
}
