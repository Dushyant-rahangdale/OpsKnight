import { ConnectorError } from '../http';
import { summarizeIssues } from '../normalize';
import {
  asArray,
  asRecord,
  bearerOrBasic,
  httpFor,
  uniqueNames,
  type ConnectorAdapter,
} from './types';

const slug = (value: string | null) => encodeURIComponent(value ?? '');

/** Sentry issues seen in the window, most frequent first. */
export const sentryAdapter: ConnectorAdapter = {
  async test(context) {
    await httpFor(context, bearerOrBasic(context.connection.credential)).getJson(
      `/api/0/organizations/${slug(context.connection.org)}/`
    );
  },

  async errors(context, query) {
    const { org, project } = context.connection;
    // A custom query replaces Sentry's default is:unresolved; keep it unless the query sets a status itself.
    const status = /(^|\s)!?is:/.test(query.query ?? '') ? '' : 'is:unresolved';
    const search = [
      status,
      `lastSeen:>=${query.window.start.toISOString()}`,
      query.query ?? '',
      query.release && /^[A-Za-z0-9._@:/+-]{1,128}$/.test(query.release)
        ? `release:${query.release}`
        : '',
    ]
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
    const http = httpFor(context, bearerOrBasic(context.connection.credential));
    // Organization Issues supports an actual incident window; project Issues ignores statsPeriod.
    const exact = query.issueId && /^\d{1,32}$/.test(query.issueId);
    const response = await http.getJson(
      `/api/0/organizations/${slug(org)}/issues/${exact ? `${encodeURIComponent(query.issueId!)}/` : ''}`,
      {
        query: {
          query: search,
          ...(project ? { project } : {}),
          ...(query.environment ? { environment: query.environment } : {}),
          start: query.window.start.toISOString(),
          end: query.window.end.toISOString(),
          sort: 'freq',
          limit: 10,
        },
      }
    );
    const body = exact ? [response] : response;
    if (exact && project) {
      const vendorProject = asRecord(asRecord(response).project);
      if (
        String(vendorProject.slug ?? '') !== project &&
        String(vendorProject.id ?? '') !== project
      )
        throw new ConnectorError('HTTP_ERROR', 'Issue is outside the configured project', 403);
    }
    const issues = asArray(body).map(item => {
      const issue = asRecord(item);
      return {
        id: issue.shortId ?? issue.id,
        title: issue.title,
        culprit: issue.culprit,
        level: issue.level,
        status: issue.status,
        count: asRecord(issue.filtered).count,
        lifetimeCount: asRecord(issue.lifetime).count ?? issue.count,
        userCount: issue.userCount,
        firstSeen: issue.firstSeen,
        lastSeen: issue.lastSeen,
        permalink: issue.permalink,
      };
    });
    const inWindow = issues.filter(issue => {
      const first = Date.parse(String(issue.firstSeen ?? ''));
      const last = Date.parse(String(issue.lastSeen ?? ''));
      if (Number.isFinite(last) && last < query.window.start.getTime()) return false;
      if (Number.isFinite(first) && first > query.window.end.getTime()) return false;
      return issue.count === null || issue.count === undefined || Number(issue.count) !== 0;
    });
    const summary = summarizeIssues(query.query ?? '', query.window, inWindow);
    if (exact && query.eventId && /^[0-9a-f]{32}$/i.test(query.eventId)) {
      try {
        const event = asRecord(
          await http.getJson(
            `/api/0/organizations/${slug(org)}/issues/${encodeURIComponent(query.issueId!)}/events/${encodeURIComponent(query.eventId)}/`,
            {
              query: {
                start: query.window.start.toISOString(),
                end: query.window.end.toISOString(),
                ...(query.environment ? { environment: query.environment } : {}),
              },
            }
          )
        );
        const at = Date.parse(String(event.dateCreated ?? event.datetime ?? ''));
        const env =
          asArray(event.tags)
            .map(asRecord)
            .find(tag => tag.key === 'environment')?.value ?? event.environment;
        if (
          Number.isFinite(at) &&
          at >= query.window.start.getTime() &&
          at <= query.window.end.getTime() &&
          (!query.environment || env === query.environment)
        )
          summary.event = {
            id: query.eventId,
            at: new Date(at).toISOString(),
            environment: typeof env === 'string' ? env : null,
            release:
              typeof event.release === 'string'
                ? event.release
                : typeof asRecord(event.release).version === 'string'
                  ? String(asRecord(event.release).version)
                  : null,
          };
        else
          summary.eventGap =
            'Exact event was outside the incident window or requested environment; it was excluded.';
      } catch (error) {
        summary.eventGap = `Exact event read could not be verified (${error instanceof ConnectorError ? (error.status ? `HTTP_${error.status}` : error.code) : 'FAILED'}).`;
      }
    }
    return summary;
  },

  /** Projects of the organization (binding suggestions). */
  async services(context) {
    const body = await httpFor(context, bearerOrBasic(context.connection.credential)).getJson(
      `/api/0/organizations/${slug(context.connection.org)}/projects/`
    );
    return uniqueNames(asArray(body).map(item => asRecord(item).slug));
  },

  /** Releases created in the window (newest first), with how many new issues each brought. */
  async releases(context, query) {
    const { org, project } = context.connection;
    const body = await httpFor(context, bearerOrBasic(context.connection.credential)).getJson(
      `/api/0/organizations/${slug(org)}/releases/`,
      // Newest first: 100 so a busy release cadence still reaches back to the incident window.
      { query: { per_page: 100, ...(project ? { project } : {}) } }
    );
    const start = query.window.start.getTime();
    const end = query.window.end.getTime();
    const releases = asArray(body)
      .map(asRecord)
      .filter(release => {
        const at = Date.parse(String(release.dateReleased ?? release.dateCreated ?? ''));
        return Number.isFinite(at) && at >= start && at <= end;
      })
      .slice(0, 10)
      .map(release => ({
        version: String(release.shortVersion ?? release.version ?? '').slice(0, 80),
        at: String(release.dateReleased ?? release.dateCreated ?? ''),
        newIssues: Number(release.newGroups ?? 0),
      }));
    return { kind: 'releases', releases };
  },
};
