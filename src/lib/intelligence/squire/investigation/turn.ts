import 'server-only';
import type { AuthorizationActor } from '@/lib/authorization-policy';
import { capOutput } from '../../ai/gateway';
import {
  dataClassAllows,
  highestDataClass,
  resolveLanguageModel,
  type AiDataClass,
  type AiMessage,
  type AiRequestContext,
  type LanguageModelPort,
} from '../../ai/port';
import { redactSecrets } from '../../ai/redact';
import { AI_SETTINGS_BOUNDS, AI_SETTINGS_DEFAULTS } from '../../ai/contract';
import type { AiSettingsView } from '../../ai/settings';
import type { SquireEvent } from '../contract';
import type { EligibleConnection } from '../../connectors/service';
import type { SquireEvidenceRegistry } from '../evidence';
import { buildSquireTools, SQUIRE_TOOL_DATA_CLASS } from '../tools';
import { traceReadTool } from '../tracing';
import {
  InvestigationStartError,
  observationCharsFor,
  runInvestigation,
  standardFirstReads,
} from './engine';

const CHUNK = 48;
/**
 * Bytes of one read kept as evidence: what the planner sees of it (observationChars) less the untrusted-data
 * preamble and the evidence handles, so no handle is minted for rows the models never received.
 */
const resultBytes = (tool: string) => observationCharsFor(tool) - 700;

const NOT_FOR_DIAGNOSIS: ReadonlySet<string> = new Set(['search_product_docs', 'get_catch_up']);

export type InvestigationSettings = Pick<
  AiSettingsView,
  | 'dailyTokenBudget'
  | 'userDailyTokenBudget'
  | 'squireQuestionTokenBudget'
  | 'squireInvestigationMaxSteps'
>;

/**
 * The per-question token ceiling: the administrator's per-question budget, never more than a whole day's
 * budget (everyone's, or one person's), so a single question can always finish inside the daily limits.
 */
export function investigationCeiling(settings: InvestigationSettings): number {
  const question =
    settings.squireQuestionTokenBudget ?? AI_SETTINGS_DEFAULTS.squireQuestionTokenBudget;
  return Math.max(
    AI_SETTINGS_BOUNDS.squireQuestionTokenBudget.min,
    Math.min(question, settings.dailyTokenBudget, settings.userDailyTokenBudget)
  );
}

/** The administrator's step limit for one investigation. */
export function investigationMaxSteps(settings: InvestigationSettings): number {
  return settings.squireInvestigationMaxSteps ?? AI_SETTINGS_DEFAULTS.squireInvestigationMaxSteps;
}

type CeilingBound = 'question' | 'rule' | 'person' | 'workspace';

/** The token ceiling of this question, and which limit set it (so the person can be told what to change). */
function questionCeiling(input: {
  settings: InvestigationSettings;
  tokenCeiling?: number;
  allowance?: { workspace: number; person: number | null };
}): { tokens: number; bound: CeilingBound } {
  const candidates: Array<[number, CeilingBound]> = [
    [investigationCeiling(input.settings), 'question'],
    [input.tokenCeiling ?? Number.POSITIVE_INFINITY, 'rule'],
    [input.allowance?.person ?? Number.POSITIVE_INFINITY, 'person'],
    [input.allowance?.workspace ?? Number.POSITIVE_INFINITY, 'workspace'],
  ];
  const [tokens, bound] = candidates.reduce((low, next) => (next[0] < low[0] ? next : low));
  return { tokens: Math.max(0, Math.floor(tokens)), bound };
}

/** Said when a token limit stopped planning: which one, and who can change it. */
const BUDGET_NOTICES: Record<CeilingBound, string | null> = {
  question:
    'This question reached its investigation token budget. An administrator can raise "Tokens per investigation" in Settings → Intelligence → AI.',
  // An auto-investigation rule's own budget: shown on the rule, not to a person in chat.
  rule: null,
  person:
    'Your daily AI allowance is nearly used, so this investigation was kept short. It resets at 00:00 UTC; an administrator can raise "Daily tokens per person" in Settings → Intelligence → AI.',
  workspace:
    'The workspace\'s daily AI budget is nearly used, so this investigation was kept short. It resets at 00:00 UTC; an administrator can raise "Daily token budget" in Settings → Intelligence → AI.',
};

/** A routed port for the capability, or the conversation's own port when no route resolves. */
export async function portFor(
  capability: 'CLASSIFY' | 'SUMMARIZE' | 'DIAGNOSE',
  dataClass: AiDataClass,
  fallback: LanguageModelPort
): Promise<LanguageModelPort> {
  return (await resolveLanguageModel(capability, dataClass)) ?? fallback;
}

/**
 * One investigation turn on the chat stream: step events while it works, then the answer, citations,
 * suggestions and the saved-turn metadata, exactly like an ordinary AI answer. `finish` supplies the
 * read-only context proofs the chat module mints for every answer. If the planner fails before anything is
 * read, `fallback` produces the ordinary AI answer instead.
 */
export async function* streamInvestigation(input: {
  actor: AuthorizationActor;
  question: string;
  preamble: AiMessage[];
  context: Omit<AiRequestContext, 'capability'>;
  dataClass: AiDataClass;
  chatPort: LanguageModelPort;
  settings: InvestigationSettings;
  evidence: SquireEvidenceRegistry;
  labels: Readonly<Record<string, string>>;
  suggestions: string[];
  verifiedHash: string;
  finish: (answer: string) => Promise<SquireEvent>;
  fallback: () => AsyncGenerator<SquireEvent>;
  /** Enabled observability connections this person may use, as the ordinary AI turn receives them. */
  observability?: readonly EligibleConnection[];
  /** The knowledge index is on: offer search_knowledge to the planner. */
  knowledge?: boolean;
  /** When set, the only read tools this turn may use (an MCP connection's scopes). */
  readTools?: ReadonlySet<string>;
  /** When the answer is needed (epoch ms) or how long it may take: planning stops in time to conclude. */
  deadlineAt?: number;
  deadlineMs?: number;
  /**
   * Lower caps than the settings: an auto-investigation rule's budget, or what is left of today's budgets.
   * The lower of these and the administrator's limits applies.
   */
  tokenCeiling?: number;
  maxSteps?: number;
  /**
   * What is left of today's budgets for this person (`todayAllowance`). The question never plans past it, and
   * when it is what stops planning the person is told which budget ran low and who can raise it.
   */
  allowance?: { workspace: number; person: number | null };
  /** An evidence pack exists for the incident: read it in the first, planner-free step. */
  seedEvidence?: boolean;
  /** Planner and conclusion model routes (an auto-investigation rule may choose others). */
  routes?: {
    planner?: 'CLASSIFY' | 'SUMMARIZE' | 'DIAGNOSE';
    diagnosis?: 'CLASSIFY' | 'SUMMARIZE' | 'DIAGNOSE';
  };
  onUsage?: (usage: { inputTokens: number; cacheReadTokens: number }) => void;
}): AsyncGenerator<SquireEvent> {
  const ranClasses: AiDataClass[] = [];
  const tools = buildSquireTools(input.actor, {
    personal: dataClassAllows(input.dataClass, 'PERSONAL'),
    dataClass: input.dataClass,
    signal: input.context.signal,
    // The same sources as an ordinary AI answer: metrics, logs, traces, errors, diffs and past knowledge.
    ...(input.observability?.length ? { observability: input.observability } : {}),
    ...(input.knowledge ? { knowledge: true } : {}),
    ...(input.seedEvidence ? { evidence: true } : {}),
    observe: (name, toolInput, result) => {
      // eslint-disable-next-line security/detect-object-injection -- lookup in a fixed table; unknown names fall back
      ranClasses.push(SQUIRE_TOOL_DATA_CLASS[name] ?? 'INTERNAL');
      return input.evidence.observe(name, toolInput, result, resultBytes(name));
    },
  })
    .filter(
      tool =>
        tool.kind === 'READ' &&
        // Diagnosis needs evidence reads only: product docs and a shift hand-off add tokens, not evidence.
        !NOT_FOR_DIAGNOSIS.has(tool.name) &&
        (!input.readTools || input.readTools.has(tool.name))
    )
    .map(traceReadTool);
  const [planner, diagnoser] = await Promise.all([
    portFor(input.routes?.planner ?? 'CLASSIFY', input.dataClass, input.chatPort),
    portFor(input.routes?.diagnosis ?? 'DIAGNOSE', input.dataClass, input.chatPort),
  ]);
  const ceiling = questionCeiling(input);
  const run = runInvestigation({
    question: input.question,
    preamble: input.preamble,
    firstReads: standardFirstReads(
      tools.map(tool => tool.name),
      input.context.incidentId,
      { evidence: input.seedEvidence }
    ),
    context: input.context,
    dataClass: input.dataClass,
    planner,
    diagnoser,
    tools,
    labels: input.labels,
    ledger: input.evidence,
    envelope: capOutput,
    tokenCeiling: ceiling.tokens,
    maxSteps: Math.min(
      investigationMaxSteps(input.settings),
      input.maxSteps ?? Number.POSITIVE_INFINITY
    ),
    ...(input.onUsage ? { onUsage: input.onUsage } : {}),
    ...(input.deadlineAt !== undefined ? { deadlineAt: input.deadlineAt } : {}),
    ...(input.deadlineMs !== undefined ? { deadlineMs: input.deadlineMs } : {}),
  });
  let outcome;
  const shown = new Set<string>();
  try {
    for (;;) {
      const next = await run.next();
      if (next.done) {
        outcome = next.value;
        break;
      }
      for (const text of input.evidence.notices())
        if (!shown.has(text)) {
          shown.add(text);
          yield { type: 'notice', text };
        }
      yield next.value;
    }
  } catch (error) {
    // Only "nothing was read and the planner is unavailable" falls back; any other failure is a real error.
    if (!(error instanceof InvestigationStartError)) throw error;
    // Answer the ordinary way (the model, with tools).
    yield {
      type: 'notice',
      text: 'A step-by-step investigation could not start. Answering directly.',
    };
    yield* input.fallback();
    return;
  }
  const answer = redactSecrets(outcome.answer);
  // eslint-disable-next-line security/detect-object-injection -- bound is a member of a closed union
  const limitNotice = outcome.stop === 'budget' ? BUDGET_NOTICES[ceiling.bound] : null;
  if (limitNotice) yield { type: 'notice', text: limitNotice };
  if (outcome.partial)
    yield {
      type: 'notice',
      text: 'The investigation stopped early. This is a partial answer built from what was read.',
    };
  for (let i = 0; i < answer.length; i += CHUNK)
    yield { type: 'delta', text: answer.slice(i, i + CHUNK) };
  const citations = input.evidence.citations(answer);
  if (citations.length > 0) yield { type: 'citations', items: citations };
  yield { type: 'suggestions', items: input.suggestions };
  yield {
    type: 'memory',
    turn: {
      mode: 'ai',
      dataClass: highestDataClass([input.dataClass, ...ranClasses]),
      completion: 'COMPLETED',
      sources: input.evidence.sources(),
      verified: input.evidence.verified,
      authorizationHash: input.verifiedHash,
      ...(outcome.partial ? { notices: ['Partial investigation answer.'] } : {}),
    },
  };
  yield await input.finish(answer);
  yield { type: 'done' };
}
