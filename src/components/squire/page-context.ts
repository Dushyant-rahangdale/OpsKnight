/**
 * What page the assistant is opened on, derived from the URL only. The server reads the entity under the
 * person's own permissions or ignores it, so a wrong or crafted id grants nothing.
 *
 * Both the desktop routes (`/services/x`) and the mobile routes (`/m/services/x`) are recognised.
 */

export type SquirePageKind =
  | 'service'
  | 'team'
  | 'schedule'
  | 'runbook'
  | 'alert'
  | 'change'
  | 'postmortem'
  | 'escalation_policy'
  | 'status_page'
  | 'business_service'
  // The Analytics hub: id is the page (overview, dashboards, business-impact, schedules).
  | 'analytics'
  // A saved dashboard (its id) or a ready-made one (`template:<id>`).
  | 'dashboard';
export type SquirePageContext = {
  kind: SquirePageKind;
  id: string;
  /** Analytics pages only: the filter query on screen (period, team, service…), so "this" numbers match. */
  filters?: string;
};

const INCIDENT = /^(?:\/m)?\/incidents\/([A-Za-z0-9_-]{1,64})(?:\/|$)/;
const ENTITY =
  /^(?:\/m)?\/(services|teams|schedules|runbooks|alerts|changes|postmortems|policies)\/([A-Za-z0-9_-]{1,64})(?:\/|$)/;
/** Business services live under /services/business; checked before the service route claims them. */
const BUSINESS_SERVICE = /^\/services\/business\/([A-Za-z0-9_-]{1,64})(?:\/|$)/;
const BUSINESS_RESERVED = new Set(['new', 'setup', 'templates']);
/** Status pages are edited only on the desktop settings page; there is no mobile route for one. */
const STATUS_PAGE = /^\/settings\/status-pages\/([A-Za-z0-9_-]{1,64})(?:\/|$)/;

/** Path segments that are pages of their own, not entity ids. */
const RESERVED = new Set([
  'new',
  'create',
  'agents',
  'executions',
  'health',
  'compare',
  // /services/business and /services/graph are sections, not a service id.
  'business',
  'graph',
]);

const KINDS: Record<string, SquirePageKind> = {
  services: 'service',
  teams: 'team',
  schedules: 'schedule',
  runbooks: 'runbook',
  alerts: 'alert',
  changes: 'change',
  postmortems: 'postmortem',
  policies: 'escalation_policy',
};

export function incidentIdFromPath(pathname: string | null | undefined): string | undefined {
  const match = pathname?.match(INCIDENT);
  return match && !RESERVED.has(match[1]) ? match[1] : undefined;
}

const TEMPLATE = /^\/reports\/dashboards\/templates\/([A-Za-z0-9_-]{1,64})(?:\/|$)/;
const DASHBOARD = /^\/reports\/dashboards\/([A-Za-z0-9_-]{1,64})(?:\/|$)/;
const ANALYTICS = /^\/reports(?:\/(dashboards|business-impact|schedules))?\/?$/;
/** UI flags in an Analytics URL that are not filters. */
const NOT_FILTERS = ['edit', 'present', 'rotate', 'add', 'schedule'];
export const PAGE_FILTERS_MAX = 2_000;

function analyticsContext(pathname: string): SquirePageContext | undefined {
  const template = pathname.match(TEMPLATE);
  if (template) return { kind: 'dashboard', id: `template:${template[1]}` };
  const dashboard = pathname.match(DASHBOARD);
  if (dashboard && dashboard[1] !== 'templates') return { kind: 'dashboard', id: dashboard[1] };
  const page = pathname.match(ANALYTICS);
  return page ? { kind: 'analytics', id: page[1] ?? 'overview' } : undefined;
}

/** The filter part of an Analytics URL's query string, without UI flags; undefined when empty or too long. */
export function analyticsFiltersFromSearch(search: string | null | undefined): string | undefined {
  const query = new URLSearchParams(search ?? '');
  for (const key of NOT_FILTERS) query.delete(key);
  const filters = query.toString();
  return filters && filters.length <= PAGE_FILTERS_MAX ? filters : undefined;
}

export function pageContextFromPath(
  pathname: string | null | undefined
): SquirePageContext | undefined {
  const analytics = pathname ? analyticsContext(pathname) : undefined;
  if (analytics) return analytics;
  const statusPage = pathname?.match(STATUS_PAGE);
  if (statusPage) return { kind: 'status_page', id: statusPage[1] };
  const business = pathname?.match(BUSINESS_SERVICE);
  if (business) {
    return BUSINESS_RESERVED.has(business[1])
      ? undefined
      : { kind: 'business_service', id: business[1] };
  }
  const match = pathname?.match(ENTITY);
  if (!match || RESERVED.has(match[2])) return undefined;
  const kind = KINDS[match[1]];
  return kind ? { kind, id: match[2] } : undefined;
}

/** What the assistant's context chip says about the page it was opened on. */
export type SquireContextSubject = 'incident' | SquirePageKind;
export interface SquireContextDescription {
  subject: SquireContextSubject | 'general';
  /** The chip's text, for example "Discussing this service". */
  label: string;
}

/**
 * The context the assistant has on this page, in words. An incident wins over any other entity, the
 * same order the request uses. Without either the conversation is general.
 */
export function describeSquireContext(
  pathname: string | null | undefined
): SquireContextDescription {
  const subject: SquireContextSubject | undefined = incidentIdFromPath(pathname)
    ? 'incident'
    : pageContextFromPath(pathname)?.kind;
  if (!subject) return { subject: 'general', label: 'General conversation' };
  if (subject === 'analytics') return { subject, label: 'Discussing the Analytics on screen' };
  return { subject, label: `Discussing this ${subject.replaceAll('_', ' ')}` };
}
