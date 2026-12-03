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
    const search = [status, `lastSeen:>=${query.window.start.toISOString()}`, query.query ?? '']
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
    const http = httpFor(context, bearerOrBasic(context.connection.credential));
    const body = project
      ? await http.getJson(`/api/0/projects/${slug(org)}/${slug(project)}/issues/`, {
          query: { query: search, statsPeriod: '24h', sort: 'freq', limit: 10 },
        })
      : await http.getJson(`/api/0/organizations/${slug(org)}/issues/`, {
          query: {
            query: search,
            start: query.window.start.toISOString(),
            end: query.window.end.toISOString(),
            sort: 'freq',
            limit: 10,
          },
        });
    const issues = asArray(body).map(item => {
      const issue = asRecord(item);
      return {
        id: issue.shortId ?? issue.id,
        title: issue.title,
        culprit: issue.culprit,
        level: issue.level,
        status: issue.status,
        count: issue.count,
        userCount: issue.userCount,
        firstSeen: issue.firstSeen,
        lastSeen: issue.lastSeen,
        permalink: issue.permalink,
      };
    });
    return summarizeIssues(query.query ?? '', query.window, issues);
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
