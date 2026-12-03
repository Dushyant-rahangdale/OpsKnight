import 'server-only';
import prisma from '@/lib/prisma';
import type { AuthorizationActor } from '@/lib/authorization-policy';
import { serviceReadWhere } from '@/lib/authorization-filters';
import { serviceSettingsHref } from '@/components/service/settings/sections';
import { opsHelpersOn, type OnDemandDetail } from './on-demand';
import type { ServiceNextStep } from './service-health';

/** A readable service in the same team, reduced to what can be copied from it. */
export type SetupPeer = {
  name: string;
  sameTier: boolean;
  policyName: string | null;
  integrationTypes: string[];
  channelKinds: string[];
};

export type SetupGaps = { policy: boolean; integrations: boolean; channels: boolean };

/** The value most peers use, peers in the same tier counted first; null when no peer has one. */
function mostCommon(peers: SetupPeer[], valuesOf: (peer: SetupPeer) => string[]) {
  const byValue = new Map<string, SetupPeer[]>();
  for (const peer of peers)
    for (const value of new Set(valuesOf(peer)))
      byValue.set(value, [...(byValue.get(value) ?? []), peer]);
  const ranked = [...byValue.entries()].sort(
    ([a, pa], [b, pb]) =>
      pb.filter(p => p.sameTier).length - pa.filter(p => p.sameTier).length ||
      pb.length - pa.length ||
      a.localeCompare(b)
  );
  if (!ranked.length) return null;
  const [value, users] = ranked[0];
  const names = [...users].sort((x, y) => Number(y.sameTier) - Number(x.sameTier)).map(p => p.name);
  const usedBy = names.length > 1 ? `${names[0]} and ${names.length - 1} more` : names[0];
  return { value, usedBy };
}

/** What to copy from similar services for each setup gap; deterministic, so every value is shown as-is. */
export function serviceSetupSuggestions(gaps: SetupGaps, peers: SetupPeer[]): ServiceNextStep[] {
  const steps: ServiceNextStep[] = [];
  const policy = gaps.policy && mostCommon(peers, p => (p.policyName ? [p.policyName] : []));
  if (policy)
    steps.push({
      label: `Use escalation policy "${policy.value}" (used by ${policy.usedBy})`,
      section: 'escalation',
    });
  const integration = gaps.integrations && mostCommon(peers, p => p.integrationTypes);
  if (integration)
    steps.push({
      label: `Connect a "${integration.value}" alert source (used by ${integration.usedBy})`,
      section: 'integrations',
    });
  const channel = gaps.channels && mostCommon(peers, p => p.channelKinds);
  if (channel)
    steps.push({
      label: `Post incident updates to ${channel.value} (used by ${channel.usedBy})`,
      section: 'notifications',
    });
  return steps;
}

const PEER_SELECT = {
  name: true,
  slaTier: true,
  escalationPolicyId: true,
  slackChannel: true,
  slackWebhookUrl: true,
  webhookUrl: true,
  policy: { select: { name: true } },
  integrations: { where: { enabled: true }, select: { type: true } },
  _count: {
    select: {
      integrations: { where: { enabled: true } },
      slackDestinations: { where: { enabled: true } },
      microsoftTeamsDestinations: { where: { enabled: true } },
      webhookIntegrations: { where: { enabled: true } },
    },
  },
} as const;

/**
 * "Suggest a setup from similar services": for each missing piece, what readable services in the same team
 * (same tier first) use. No model call; the person applies a suggestion through the linked settings form.
 */
export async function serviceSetupSuggestionsBrief(
  actor: AuthorizationActor,
  serviceId: string
): Promise<OnDemandDetail | null> {
  if (actor.status !== 'ACTIVE' || !(await opsHelpersOn())) return null;
  const readable = serviceReadWhere(actor);
  const service = await prisma.service.findFirst({
    where: { AND: [readable, { id: serviceId }] },
    select: { teamId: true, ...PEER_SELECT },
  });
  if (!service) return null;
  const channelKinds = (s: Omit<NonNullable<typeof service>, 'teamId'>) => [
    ...(s.slackChannel || s.slackWebhookUrl || s._count.slackDestinations ? ['Slack'] : []),
    ...(s._count.microsoftTeamsDestinations ? ['Microsoft Teams'] : []),
    ...(s.webhookUrl || s._count.webhookIntegrations ? ['a webhook'] : []),
  ];
  const gaps: SetupGaps = {
    policy: !service.escalationPolicyId,
    integrations: service._count.integrations === 0,
    channels: channelKinds(service).length === 0,
  };
  if (!gaps.policy && !gaps.integrations && !gaps.channels)
    return {
      detail: 'Escalation, alert source and team channel are already set up.',
      phrasing: null,
    };
  const peers = service.teamId
    ? await prisma.service.findMany({
        where: { AND: [readable, { teamId: service.teamId, id: { not: serviceId } }] },
        select: PEER_SELECT,
        orderBy: { name: 'asc' },
        take: 50,
      })
    : [];
  const steps = serviceSetupSuggestions(
    gaps,
    peers.map(peer => ({
      name: peer.name,
      sameTier: Boolean(service.slaTier) && peer.slaTier === service.slaTier,
      policyName: peer.policy?.name ?? null,
      integrationTypes: peer.integrations.map(i => i.type),
      channelKinds: channelKinds(peer),
    }))
  );
  if (!steps.length)
    return {
      detail: service.teamId
        ? 'No other service you can see in this team has these pieces set up yet.'
        : 'This service has no team, so there are no similar services to copy from.',
      phrasing: null,
    };
  return {
    // The suggestions themselves are the links, so the text only says where they come from.
    detail: `Based on ${peers.length} other ${peers.length === 1 ? 'service' : 'services'} you can see in this team. Open a suggestion to review and save it in settings.`,
    phrasing: null,
    links: steps.map(step => ({
      label: step.label,
      href: serviceSettingsHref(serviceId, step.section),
    })),
  };
}
