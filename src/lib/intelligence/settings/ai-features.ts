/**
 * Every Squire and AI-powered feature in one list, with whether it is on, whether it needs an AI model and
 * where to change it. Pure, so the page and the tests share it. Where a feature lives is not obvious from the
 * settings tabs (some are global switches, some per service, some on the Assistant tab), which is why this list
 * exists.
 */
import { definitionSchema } from '../auto-investigation/contract';
import { scopeChain } from '../auto-investigation/evaluate';
import { intelligenceSettingsHref } from './routes';

export interface AutoInvestigationPolicySummary {
  scopeKey: string;
  mode: string;
  inheritParent: boolean;
  definition: unknown;
}

function listFilterMatches(
  filter: { in?: readonly string[]; notIn?: readonly string[] } | undefined,
  value: string | null
): boolean {
  if (!filter) return true;
  if (filter.in && filter.in.length > 0 && (!value || !filter.in.includes(value))) return false;
  if (filter.notIn && value && filter.notIn.includes(value)) return false;
  return true;
}

/**
 * Counts services whose incidents can be automatically investigated by an active AutoInvestigationPolicy
 * (service, team, or workspace rule) or a legacy per-service switch.
 */
export function countEnabledInvestigationServices(
  services: ReadonlyArray<{ id: string; teamId: string | null }>,
  policies: ReadonlyArray<AutoInvestigationPolicySummary>,
  legacyServiceIds: ReadonlySet<string> = new Set()
): number {
  const byScope = new Map(
    policies.map(policy => {
      const parsed = definitionSchema.safeParse(policy.definition ?? {});
      return [
        policy.scopeKey,
        {
          ...policy,
          rules: parsed.success ? parsed.data.rules : [],
        },
      ];
    })
  );
  let count = 0;
  for (const service of services) {
    let decided = false;
    for (const key of scopeChain(service.id, service.teamId)) {
      const policy = byScope.get(key);
      if (!policy) continue;
      if (policy.mode === 'OFF') {
        decided = true;
        break;
      }
      const matchesService = policy.rules.some(
        rule =>
          rule.enabled &&
          listFilterMatches(rule.match.services, service.id) &&
          listFilterMatches(rule.match.teams, service.teamId)
      );
      if (matchesService) {
        if (policy.mode === 'ON') count += 1;
        decided = true;
        break;
      }
      if (!policy.inheritParent) {
        decided = true;
        break;
      }
    }
    if (!decided && legacyServiceIds.has(service.id)) {
      count += 1;
    }
  }
  return count;
}

export interface AiFeatureState {
  ai: {
    enabled: boolean;
    /** At least one provider is enabled. */
    hasModel: boolean;
    squireEnabled: boolean;
    historyEnabled: boolean;
    extendedActions: boolean;
    resultCache: boolean;
    embeddings: boolean;
    chatOps: boolean;
    mcp: boolean;
    mobile: boolean;
  };
  intelligence: {
    handoffSummary: boolean;
    pageContext: boolean;
    peopleInsights: boolean;
    warRoomKickoff: boolean;
    warRoomCapture: boolean;
  };
  digestEnabled: boolean;
  knowledgeEnabled: boolean;
  services: {
    total: number;
    briefing: number;
    nudge: number;
    postmortemDraft: number;
    investigation: number;
  };
}

/** `needs-model`: switched on, but nothing can write the AI part until a model is added. */
export type AiFeatureStatus = 'on' | 'off' | 'needs-model';

export interface AiFeatureRow {
  id: string;
  title: string;
  /** One plain sentence on what it does for people. */
  what: string;
  status: AiFeatureStatus;
  /** Shown beside the status, for example "3 of 12 services". */
  detail?: string;
  href: string;
  linkLabel: string;
}

export interface AiFeatureGroup {
  id: string;
  title: string;
  rows: AiFeatureRow[];
}

const perService = (count: number, total: number) =>
  total === 0 ? 'No services yet' : `${count} of ${total} services`;

export function aiFeatureGroups(state: AiFeatureState): AiFeatureGroup[] {
  const { ai, intelligence, services } = state;
  const modelReady = ai.enabled && ai.hasModel;
  /** A feature that needs a model: off while its switch is off, and "needs a model" when on without one. */
  const withModel = (switchedOn: boolean): AiFeatureStatus =>
    !switchedOn ? 'off' : ai.hasModel && ai.enabled ? 'on' : 'needs-model';
  const plain = (on: boolean): AiFeatureStatus => (on ? 'on' : 'off');
  const assistant = intelligenceSettingsHref('assistant', 'assistant');
  const providers = intelligenceSettingsHref('assistant', 'providers');
  const proactive = intelligenceSettingsHref('assistant', 'proactive');
  const engine = intelligenceSettingsHref('engine', 'general');

  return [
    {
      id: 'assistant',
      title: 'The assistant',
      rows: [
        {
          id: 'squire',
          title: 'Squire in the app',
          what: 'The assistant people can ask about incidents, services and on-call. It answers from your own data even without a model.',
          status: plain(ai.squireEnabled),
          href: assistant,
          linkLabel: 'Change',
        },
        {
          id: 'ai-answers',
          title: 'Written answers from an AI model',
          what: 'Lets Squire answer in full sentences and write summaries instead of listing facts.',
          status: ai.enabled ? (ai.hasModel ? 'on' : 'needs-model') : 'off',
          href: ai.hasModel ? assistant : providers,
          linkLabel: ai.hasModel ? 'Change' : 'Add a model',
        },
        {
          id: 'history',
          title: 'Saved conversations',
          what: 'People can keep and reopen their chats with Squire.',
          status: plain(ai.historyEnabled),
          href: assistant,
          linkLabel: 'Change',
        },
        {
          id: 'extended-actions',
          title: 'Extended actions',
          what: 'Squire can propose escalating, changing urgency, snoozing or publishing a status update. Nothing happens until the person confirms.',
          status: plain(ai.extendedActions),
          href: assistant,
          linkLabel: 'Change',
        },
        {
          id: 'result-cache',
          title: 'Reuse unchanged answers',
          what: 'Saves cost: a repeated summary is reused when nothing it reads has changed.',
          status: plain(ai.resultCache),
          href: assistant,
          linkLabel: 'Change',
        },
      ],
    },
    {
      id: 'summaries',
      title: 'Summaries and drafts',
      rows: [
        {
          id: 'incident-summary',
          title: 'Incident summary',
          what: 'A "Summarise this incident" button on the incident page, written on request and never saved.',
          status: modelReady ? 'on' : ai.enabled ? 'needs-model' : 'off',
          detail: modelReady ? 'Needs a model that may read incident text' : undefined,
          href: ai.hasModel ? providers : providers,
          linkLabel: ai.hasModel ? 'Check data limit' : 'Add a model',
        },
        {
          id: 'postmortem-draft',
          title: 'Postmortem Auto-Draft',
          what: 'Drafts a postmortem from the incident record for a person to edit.',
          status: modelReady ? 'on' : ai.enabled ? 'needs-model' : 'off',
          href: providers,
          linkLabel: ai.hasModel ? 'Check data limit' : 'Add a model',
        },
        {
          id: 'handoff',
          title: 'Shift handoff summary',
          what: 'A short summary of open incidents for the person coming on call.',
          status: withModel(intelligence.handoffSummary),
          href: engine,
          linkLabel: 'Change',
        },
        {
          id: 'digest',
          title: 'Weekly digest',
          what: 'A weekly email with what Intelligence found and prevented.',
          status: plain(state.digestEnabled),
          href: intelligenceSettingsHref('engine', 'digest'),
          linkLabel: 'Change',
        },
      ],
    },
    {
      id: 'proactive',
      title: 'Proactive help, set per service',
      rows: [
        {
          id: 'briefing',
          title: 'Incident briefings',
          what: 'Squire writes a short briefing when an incident opens on the service.',
          status: withModel(services.briefing > 0),
          detail: perService(services.briefing, services.total),
          href: proactive,
          linkLabel: 'Choose services',
        },
        {
          id: 'nudge',
          title: 'Stakeholder update reminders',
          what: 'Reminds the team when a stakeholder update is overdue.',
          status: plain(services.nudge > 0),
          detail: perService(services.nudge, services.total),
          href: proactive,
          linkLabel: 'Choose services',
        },
        {
          id: 'postmortem-on-resolve',
          title: 'Postmortem drafts on resolve',
          what: 'Starts a draft when an incident on the service is resolved.',
          status: withModel(services.postmortemDraft > 0),
          detail: perService(services.postmortemDraft, services.total),
          href: proactive,
          linkLabel: 'Choose services',
        },
        {
          id: 'investigation',
          title: 'Automatic investigation',
          what: 'Starts an investigation by itself when a high-urgency incident opens.',
          status: withModel(services.investigation > 0),
          detail: perService(services.investigation, services.total),
          href: intelligenceSettingsHref('assistant', 'auto-investigation'),
          linkLabel: 'Choose services',
        },
      ],
    },
    {
      id: 'where',
      title: 'Where people can ask Squire',
      rows: [
        {
          id: 'chatops',
          title: 'Slack and Microsoft Teams',
          what: 'Mention the app in a channel or a war room.',
          status: plain(ai.chatOps),
          href: assistant,
          linkLabel: 'Change',
        },
        {
          id: 'mcp',
          title: 'AI assistants over MCP',
          what: 'Lets tools such as Claude or Cursor ask Squire through the MCP connection.',
          status: plain(ai.mcp),
          href: assistant,
          linkLabel: 'Change',
        },
        {
          id: 'mobile',
          title: 'Mobile app',
          what: 'Squire in the mobile experience.',
          status: plain(ai.mobile),
          href: assistant,
          linkLabel: 'Change',
        },
      ],
    },
    {
      id: 'search',
      title: 'Search, memory and context',
      rows: [
        {
          id: 'semantic-search',
          title: 'Search by meaning',
          what: 'Finds similar incidents by meaning, not just matching words. Sends masked titles to the model.',
          status: withModel(ai.embeddings),
          href: intelligenceSettingsHref('assistant', 'assistant'),
          linkLabel: 'Change',
        },
        {
          id: 'knowledge',
          title: 'Your documentation',
          what: 'Squire searches your own runbooks and guides from a Git repository or an archive.',
          status: plain(state.knowledgeEnabled),
          href: intelligenceSettingsHref('assistant', 'knowledge-memory'),
          linkLabel: 'Change',
        },
        {
          id: 'page-context',
          title: 'Page context',
          what: 'Squire knows which incident or service you are looking at.',
          status: plain(intelligence.pageContext),
          href: engine,
          linkLabel: 'Change',
        },
        {
          id: 'people-insights',
          title: 'Suggest people',
          what: 'Suggests who to bring in, based on who handled similar incidents.',
          status: plain(intelligence.peopleInsights),
          href: engine,
          linkLabel: 'Change',
        },
        {
          id: 'war-room',
          title: 'War room help',
          what: 'Kicks off a war room and captures decisions for the timeline.',
          status: plain(intelligence.warRoomKickoff || intelligence.warRoomCapture),
          href: engine,
          linkLabel: 'Change',
        },
      ],
    },
  ];
}
