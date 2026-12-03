/**
 * "Add responder" and "Reassign" from the incident card's More actions menu: a Slack modal with a
 * person picker, validated inline on submit, then queued as a durable ChatOps intent that runs the
 * lifecycle command as the person who clicked.
 */
import { z } from 'zod/v3';
import prisma from '@/lib/prisma';
import { logger } from '@/lib/logger';
import { normalizeError } from '@/lib/errors';
import { enqueueChatOpsIntent } from '@/lib/chatops/intents';
import { escapeSlack } from '@/lib/chatops/squire/render';
import {
  SLACK_CONFIRM_ACTIONS,
  SLACK_MODAL_ACTIONS,
  type SlackConfirmAction,
  type SlackModalAction,
} from '@/lib/chatops/slack-action-map';
import { MAX_REOPEN_REASON_LENGTH } from '@/lib/incidents/reopen-reason';
import { isOpsKnightIncidentCard, SLACK_INCIDENT_CARD_BLOCK_ID } from '@/lib/slack/incident-card';
import { resolveOpsKnightUser, workspaceBotToken } from '@/lib/chatops/slash-commands';
import {
  chatOpsLifecycleErrorMessage,
  executeChatOpsAssignment,
  executeChatOpsJoinResponder,
  executeChatOpsNote,
  executeChatOpsPage,
} from '@/lib/incidents/chatops-lifecycle';
import { describeManualEscalation } from '@/lib/escalation/manual-target';

export const SLACK_INCIDENT_MODAL_CALLBACK_IDS: Record<SlackModalAction, string> = {
  add_responder: 'opsknight_incident_add_responder',
  reassign: 'opsknight_incident_reassign',
};
const PERSON = { block: 'modal_person', action: 'value' } as const;
const NOTE = { block: 'modal_note', action: 'value' } as const;
const REASON = { block: 'modal_reason', action: 'value' } as const;

const plain = (text: string) => ({ type: 'plain_text' as const, text: text.slice(0, 75) });

const metadataSchema = z.object({
  incidentId: z.string().min(1).max(64),
  channelId: z.string().max(64).optional(),
  messageTs: z.string().max(32).optional(),
  responseUrl: z.string().max(500).optional(),
  /** The card's thread, so the clicker's ephemeral confirmation lands where they clicked. */
  threadTs: z.string().max(32).optional(),
  /** The clicked message was an OpsKnight incident card, so the result may replace it. */
  card: z.boolean().optional(),
});
type ModalMetadata = z.infer<typeof metadataSchema>;

const submissionSchema = z.object({
  personSlackId: z.string().regex(/^[UW][A-Z0-9]{2,20}$/, 'Pick a person.'),
  note: z.string().trim().max(1000).optional(),
});

export function buildIncidentActionModal(action: SlackModalAction, metadata: ModalMetadata) {
  const adding = action === 'add_responder';
  return {
    type: 'modal',
    callback_id: adding
      ? SLACK_INCIDENT_MODAL_CALLBACK_IDS.add_responder
      : SLACK_INCIDENT_MODAL_CALLBACK_IDS.reassign,
    title: plain(adding ? 'Add responder' : 'Reassign incident'),
    submit: plain(adding ? 'Add' : 'Reassign'),
    close: plain('Cancel'),
    private_metadata: JSON.stringify(metadata),
    blocks: [
      {
        type: 'input',
        block_id: PERSON.block,
        label: plain(adding ? 'Who should be paged?' : 'Reassign to'),
        element: {
          type: 'users_select',
          action_id: PERSON.action,
          placeholder: plain('Pick a person'),
        },
      },
      ...(adding
        ? [
            {
              type: 'input',
              block_id: NOTE.block,
              optional: true,
              label: plain('Note'),
              element: {
                type: 'plain_text_input',
                action_id: NOTE.action,
                multiline: true,
                max_length: 1000,
              },
            },
          ]
        : []),
    ],
  };
}

const CONFIRM_MODALS = new Map<
  SlackConfirmAction,
  { callbackId: string; title: string; submit: string; text: string }
>([
  [
    'reopen',
    {
      callbackId: 'opsknight_incident_reopen',
      title: 'Reopen incident',
      submit: 'Reopen',
      text: 'Escalation starts again from the first level and responders are notified.',
    },
  ],
  [
    'declare_major',
    {
      callbackId: 'opsknight_incident_declare_major',
      title: 'Declare major incident',
      submit: 'Declare',
      text: 'Raises the incident to P1 and high urgency and notifies responders.',
    },
  ],
  [
    'stand_down_major',
    {
      callbackId: 'opsknight_incident_stand_down_major',
      title: 'Stand down major',
      submit: 'Stand down',
      text: 'The incident stays open but is no longer a major incident.',
    },
  ],
]);

/** Reopen (with an optional reason, as on Teams and the web) and Declare / Stand down major. */
export function buildIncidentConfirmModal(action: SlackConfirmAction, metadata: ModalMetadata) {
  const copy = CONFIRM_MODALS.get(action)!;
  return {
    type: 'modal',
    callback_id: copy.callbackId,
    title: plain(copy.title),
    submit: plain(copy.submit),
    close: plain('Cancel'),
    private_metadata: JSON.stringify(metadata),
    blocks: [
      { type: 'section', text: { type: 'plain_text', text: copy.text } },
      ...(action === 'reopen'
        ? [
            {
              type: 'input',
              block_id: REASON.block,
              optional: true,
              label: plain('Reason'),
              element: {
                type: 'plain_text_input',
                action_id: REASON.action,
                multiline: true,
                max_length: MAX_REOPEN_REASON_LENGTH,
              },
            },
          ]
        : []),
    ],
  };
}

type BlockActionsPayload = {
  team?: { id?: unknown };
  trigger_id?: unknown;
  response_url?: unknown;
  channel?: { id?: unknown };
  container?: { channel_id?: unknown; message_ts?: unknown; thread_ts?: unknown };
  message?: unknown;
  actions?: Array<{ value?: unknown; selected_option?: { value?: unknown } }>;
};

const asString = (value: unknown) => (typeof value === 'string' ? value : undefined);

/**
 * Actions route: opens the modal inline, before any database work, because Slack's trigger_id is
 * only valid for three seconds. Refusals are ephemeral and never replace the card.
 */
export async function openIncidentActionModal(payload: BlockActionsPayload): Promise<Response> {
  const refuse = (text: string) =>
    Response.json({ response_type: 'ephemeral', replace_original: false, text });
  let selected: { action?: unknown; incidentId?: unknown } = {};
  try {
    // Overflow options carry `selected_option.value`; the Reopen button carries `value`.
    const raw = payload.actions?.[0]?.selected_option?.value ?? payload.actions?.[0]?.value;
    selected = JSON.parse(asString(raw) ?? '{}');
  } catch {
    // handled below
  }
  const action = SLACK_MODAL_ACTIONS.find(candidate => candidate === selected.action);
  const confirmAction = SLACK_CONFIRM_ACTIONS.find(candidate => candidate === selected.action);
  const incidentId = asString(selected.incidentId);
  const teamId = asString(payload.team?.id);
  const triggerId = asString(payload.trigger_id);
  if ((!action && !confirmAction) || !incidentId || !teamId || !triggerId) {
    return refuse('⚠️ This menu is no longer valid. Open the incident in OpsKnight.');
  }
  const messageTs = asString(payload.container?.message_ts);
  const threadTs = asString(payload.container?.thread_ts);
  const metadata: ModalMetadata = {
    incidentId,
    ...(asString(payload.channel?.id ?? payload.container?.channel_id)
      ? { channelId: asString(payload.channel?.id ?? payload.container?.channel_id) }
      : {}),
    ...(asString(payload.container?.message_ts)
      ? { messageTs: asString(payload.container?.message_ts) }
      : {}),
    ...(asString(payload.response_url) ? { responseUrl: asString(payload.response_url) } : {}),
    // A card that is itself a thread reply: its thread_ts differs from its own ts.
    ...(threadTs && threadTs !== messageTs ? { threadTs } : {}),
    ...(isOpsKnightIncidentCard(payload.message) ? { card: true } : {}),
  };
  const fallback = refuse(
    '⚠️ Could not open the form. Try again, or use the incident in OpsKnight.'
  );
  try {
    const token = await workspaceBotToken(teamId);
    if (!token) return fallback;
    const response = await fetch('https://slack.com/api/views.open', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        trigger_id: triggerId,
        view: confirmAction
          ? buildIncidentConfirmModal(confirmAction, metadata)
          : buildIncidentActionModal(action!, metadata),
      }),
      signal: AbortSignal.timeout(2_000),
    });
    const data = (await response.json().catch(() => ({}))) as { ok?: boolean; error?: string };
    if (data.ok) return new Response(null, { status: 200 });
    logger.warn('[ChatOps] Slack incident modal did not open', { error: data.error });
    return fallback;
  } catch (error) {
    logger.warn('[ChatOps] Slack incident modal failed', {
      error: error instanceof Error ? error.name : 'error',
    });
    return fallback;
  }
}

type ViewValues = Record<string, Record<string, { value?: unknown; selected_user?: unknown }>>;

export function incidentModalActionForCallback(callbackId: unknown): SlackModalAction | null {
  return (
    (Object.entries(SLACK_INCIDENT_MODAL_CALLBACK_IDS).find(([, id]) => id === callbackId)?.[0] as
      SlackModalAction | undefined) ?? null
  );
}

/** Validates a submission; errors are keyed by block id, as Slack's `response_action: errors` wants. */
export function parseIncidentModalSubmission(values: ViewValues | undefined) {
  const read = (spec: { block: string; action: string }) => {
    const entry = Object.entries(values ?? {}).find(([id]) => id === spec.block)?.[1];
    const field = entry ? Object.values(entry)[0] : undefined;
    const raw = field?.selected_user ?? field?.value;
    return typeof raw === 'string' && raw ? raw : undefined;
  };
  const parsed = submissionSchema.safeParse({
    personSlackId: read(PERSON) ?? '',
    note: read(NOTE),
  });
  if (parsed.success) return { ok: true as const, value: parsed.data };
  const errors: Record<string, string> = {};
  for (const issue of parsed.error.issues) {
    errors[issue.path[0] === 'note' ? NOTE.block : PERSON.block] ??= issue.message;
  }
  return { ok: false as const, errors };
}

export interface IncidentModalSubmissionPayload {
  __kind: 'INCIDENT_MODAL_SUBMISSION';
  action: SlackModalAction;
  incidentId: string;
  personSlackId: string;
  note?: string;
  team_id: string;
  enterprise_id?: string;
  user_id: string;
  channel_id?: string;
  response_url?: string;
  __opsknightIntentId?: string;
}

/** Actions route: a `view_submission` for either modal. Invalid input is answered on the form. */
export async function acceptIncidentModalSubmission(
  action: SlackModalAction,
  payload: {
    team?: { id?: unknown };
    enterprise?: { id?: unknown } | null;
    user?: { id?: unknown };
    view?: { state?: { values?: ViewValues }; private_metadata?: unknown };
  },
  signature: string
): Promise<Response> {
  const parsed = parseIncidentModalSubmission(payload.view?.state?.values);
  if (!parsed.ok) return Response.json({ response_action: 'errors', errors: parsed.errors });
  const teamId = asString(payload.team?.id);
  const userId = asString(payload.user?.id);
  let metadata: ModalMetadata | null = null;
  try {
    const meta = metadataSchema.safeParse(
      JSON.parse(asString(payload.view?.private_metadata) ?? '')
    );
    if (meta.success) metadata = meta.data;
  } catch {
    // reported below
  }
  if (!teamId || !userId || !metadata) {
    return Response.json({
      response_action: 'errors',
      errors: { [PERSON.block]: 'This form expired. Close it and open it again from the card.' },
    });
  }
  const enterpriseId = asString(payload.enterprise?.id);
  const queued: IncidentModalSubmissionPayload = {
    __kind: 'INCIDENT_MODAL_SUBMISSION',
    action,
    incidentId: metadata.incidentId,
    personSlackId: parsed.value.personSlackId,
    ...(parsed.value.note ? { note: parsed.value.note } : {}),
    team_id: teamId,
    ...(enterpriseId ? { enterprise_id: enterpriseId } : {}),
    user_id: userId,
    ...(metadata.channelId ? { channel_id: metadata.channelId } : {}),
    ...(metadata.responseUrl ? { response_url: metadata.responseUrl } : {}),
  };
  try {
    await enqueueChatOpsIntent({
      kind: 'INTERACTIVE_ACTION',
      signature,
      workspaceId: teamId,
      channelId: metadata.channelId ?? '',
      slackUserId: userId,
      payload: { ...queued },
    });
  } catch (error) {
    logger.error('[ChatOps] Could not queue an incident modal submission', {
      error: error instanceof Error ? error.name : 'error',
    });
    return Response.json({
      response_action: 'errors',
      errors: { [PERSON.block]: 'OpsKnight could not save this right now. Try again.' },
    });
  }
  return new Response(null, { status: 200 });
}

const ephemeralReply = (text: string) => ({
  response_type: 'ephemeral' as const,
  replace_original: false,
  text,
});

/**
 * Worker: runs the lifecycle command as the person who submitted, with the normal permission
 * checks. The live card and its thread reply are refreshed by the command's own outbox effects.
 */
export async function handleIncidentModalSubmission(payload: IncidentModalSubmissionPayload) {
  const parsed = submissionSchema.safeParse({
    personSlackId: payload.personSlackId,
    note: payload.note,
  });
  const action = SLACK_MODAL_ACTIONS.find(a => a === payload.action);
  if (!parsed.success || !action || !payload.incidentId) {
    return ephemeralReply('⚠️ The form was incomplete.');
  }
  const workspace = { teamId: payload.team_id, enterpriseId: payload.enterprise_id || null };
  try {
    const incident = await prisma.incident.findUnique({
      where: { id: payload.incidentId },
      select: {
        serviceId: true,
        slackWorkspaceId: true,
        service: {
          select: { slackWorkspaceId: true, slackIntegration: { select: { workspaceId: true } } },
        },
      },
    });
    const incidentWorkspace =
      incident?.slackWorkspaceId ||
      incident?.service.slackIntegration?.workspaceId ||
      incident?.service.slackWorkspaceId;
    const { slackWorkspaceMatches } = await import('@/lib/slack/workspace-match');
    const inWorkspace = await slackWorkspaceMatches({
      teamId: payload.team_id,
      enterpriseId: payload.enterprise_id || null,
      incidentWorkspaceId: incidentWorkspace,
      serviceId: incident?.serviceId,
    });
    if (!incident || !inWorkspace) {
      return ephemeralReply('⚠️ Incident not found.');
    }
    const token = await workspaceBotToken(payload.team_id);
    const actor = token ? await resolveOpsKnightUser(payload.user_id, token, workspace) : null;
    if (!actor) {
      return ephemeralReply(
        '⚠️ Your Slack account is not linked to an active OpsKnight account. Match the email addresses before changing incidents.'
      );
    }
    const target = await resolveOpsKnightUser(parsed.data.personSlackId, token!, workspace);
    if (!target) {
      return ephemeralReply(
        `⚠️ <@${parsed.data.personSlackId}> is not linked to an active OpsKnight account (their emails must match), so nothing changed.`
      );
    }
    const idempotency = payload.__opsknightIntentId
      ? { key: payload.__opsknightIntentId, principalId: `chatops:${payload.user_id}` }
      : undefined;
    const common = {
      incidentId: payload.incidentId,
      actor: { id: actor.id, name: actor.name },
      targetUserId: target.id,
      provider: 'SLACK' as const,
      ...(idempotency ? { idempotency } : {}),
    };
    if (action === 'reassign') {
      const result = await executeChatOpsAssignment(common);
      return ephemeralReply(
        result.changed
          ? `🙋 Incident reassigned to *${escapeSlack(target.name)}*.`
          : `ℹ️ Incident is already assigned to *${escapeSlack(target.name)}*.`
      );
    }
    // Adding someone else pages them (ownership unchanged); adding yourself only follows.
    const paging = target.id !== actor.id;
    const paged = paging
      ? await executeChatOpsPage({
          incidentId: payload.incidentId,
          actor: common.actor,
          target: { kind: 'user', userId: target.id },
          provider: 'SLACK',
          ...(idempotency ? { idempotency } : {}),
        })
      : null;
    const result = paged
      ? { changed: paged.requested && paged.execution.escalated && !paged.replayed }
      : await executeChatOpsJoinResponder(common);
    let noteFailed = false;
    if (result.changed && parsed.data.note) {
      try {
        await executeChatOpsNote({
          incidentId: payload.incidentId,
          actor: { id: actor.id, name: actor.name },
          content: `To ${target.name}: ${parsed.data.note}`,
          provider: 'SLACK',
          // Its own key, derived from the intent's, so a retry replays the join and the note once each.
          ...(idempotency
            ? {
                idempotency: {
                  key: `${idempotency.key}:note`,
                  principalId: idempotency.principalId,
                },
              }
            : {}),
        });
      } catch (noteError) {
        // A transient failure retries the whole intent (the join replays, the note is saved once).
        if (payload.__opsknightIntentId && normalizeError(noteError).retryable) throw noteError;
        // Otherwise the responder was added; say so instead of reporting the whole action as failed.
        logger.warn('[ChatOps] Responder note could not be saved', {
          incidentId: payload.incidentId,
          error: noteError,
        });
        noteFailed = true;
      }
    }
    const noteWarning = noteFailed ? ' The note could not be saved.' : '';
    if (paged)
      return ephemeralReply(
        `${paged.requested && paged.execution.escalated ? '📟' : 'ℹ️'} ${escapeSlack(describeManualEscalation(paged))}${noteWarning}`
      );
    return ephemeralReply(
      result.changed
        ? `➕ Added *${escapeSlack(target.name)}* as a responder.${noteWarning}`
        : `ℹ️ *${escapeSlack(target.name)}* is already a responder.`
    );
  } catch (error) {
    logger.warn('[ChatOps] Incident modal action rejected', {
      incidentId: payload.incidentId,
      error,
    });
    if (payload.__opsknightIntentId && normalizeError(error).retryable) throw error;
    return ephemeralReply(`⚠️ ${chatOpsLifecycleErrorMessage(error)}`);
  }
}

export function incidentConfirmActionForCallback(callbackId: unknown): SlackConfirmAction | null {
  return [...CONFIRM_MODALS].find(([, modal]) => modal.callbackId === callbackId)?.[0] ?? null;
}

// Blank is the same as absent; same 500-character cap as Teams and the web reopen dialog.
const reasonSchema = z.preprocess(
  v => (typeof v === 'string' ? v.trim() || undefined : undefined),
  z
    .string()
    .max(
      MAX_REOPEN_REASON_LENGTH,
      `Keep the reason to ${MAX_REOPEN_REASON_LENGTH} characters or fewer.`
    )
    .optional()
);

/**
 * Actions route: a submitted Reopen or Declare / Stand down modal. It is queued as the same
 * block_actions payload a card button sends, so the worker runs it through the button path
 * (workspace check, linked actor, permission check, card refresh) with no second implementation.
 */
export async function acceptIncidentConfirmSubmission(
  action: SlackConfirmAction,
  payload: {
    team?: { id?: unknown };
    enterprise?: { id?: unknown } | null;
    user?: { id?: unknown };
    view?: { state?: { values?: ViewValues }; private_metadata?: unknown };
  },
  signature: string
): Promise<Response> {
  const field = payload.view?.state?.values?.[REASON.block]?.[REASON.action];
  const reason = reasonSchema.safeParse(field?.value);
  if (!reason.success) {
    return Response.json({
      response_action: 'errors',
      errors: { [REASON.block]: reason.error.issues[0]?.message ?? 'Invalid reason.' },
    });
  }
  const teamId = asString(payload.team?.id);
  const userId = asString(payload.user?.id);
  let metadata: ModalMetadata | null = null;
  try {
    const meta = metadataSchema.safeParse(
      JSON.parse(asString(payload.view?.private_metadata) ?? '')
    );
    if (meta.success) metadata = meta.data;
  } catch {
    // reported below
  }
  if (!teamId || !userId || !metadata) {
    // Reopen has a reason field to hang the error on; the major modals have none, so close them.
    return action === 'reopen'
      ? Response.json({
          response_action: 'errors',
          errors: {
            [REASON.block]: 'This form expired. Close it and open it again from the card.',
          },
        })
      : new Response(null, { status: 200 });
  }
  const enterpriseId = asString(payload.enterprise?.id);
  const channelId = metadata.channelId;
  try {
    await enqueueChatOpsIntent({
      kind: 'INTERACTIVE_ACTION',
      signature,
      workspaceId: teamId,
      channelId: channelId ?? '',
      slackUserId: userId,
      payload: {
        __kind: 'INTERACTIVE_ACTION',
        type: 'block_actions',
        actions: [
          {
            action_id: `${action}_incident`,
            value: JSON.stringify({
              action,
              incidentId: metadata.incidentId,
              ...(reason.data ? { reason: reason.data } : {}),
            }),
          },
        ],
        user: { id: userId },
        team: { id: teamId },
        ...(enterpriseId ? { enterprise: { id: enterpriseId } } : {}),
        ...(channelId ? { channel: { id: channelId } } : {}),
        ...(channelId
          ? {
              container: {
                channel_id: channelId,
                ...(metadata.messageTs ? { message_ts: metadata.messageTs } : {}),
                ...(metadata.threadTs ? { thread_ts: metadata.threadTs } : {}),
              },
            }
          : {}),
        ...(metadata.responseUrl ? { response_url: metadata.responseUrl } : {}),
        // Only the card marker survives the modal; the reply re-renders the card from the database.
        ...(metadata.card
          ? { message: { blocks: [{ type: 'header', block_id: SLACK_INCIDENT_CARD_BLOCK_ID }] } }
          : {}),
      },
    });
  } catch (error) {
    logger.error('[ChatOps] Could not queue an incident confirm submission', {
      error: error instanceof Error ? error.name : 'error',
    });
    return action === 'reopen'
      ? Response.json({
          response_action: 'errors',
          errors: { [REASON.block]: 'OpsKnight could not save this right now. Try again.' },
        })
      : new Response(null, { status: 503 });
  }
  return new Response(null, { status: 200 });
}
