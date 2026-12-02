/**
 * Slack adapter for the neutral ChatOps action contract.
 * Only 4 semantic kinds are surfaced in Slack; all others are omitted (fail-closed).
 */
import type { ChatOpsActionKind } from './action-contract';

type SlackActionId =
  'ack_incident' | 'assign_me_incident' | 'resolve_incident' | 'take_command_incident';
type SlackActionValue = 'ack' | 'assign_me' | 'resolve' | 'take_command';

const KIND_TO_SLACK: ReadonlyMap<
  ChatOpsActionKind,
  { actionId: SlackActionId; actionValue: SlackActionValue; label: string }
> = new Map([
  ['ACKNOWLEDGE', { actionId: 'ack_incident', actionValue: 'ack', label: 'Acknowledge' }],
  [
    'ASSIGN_SELF',
    { actionId: 'assign_me_incident', actionValue: 'assign_me', label: 'Assign to me' },
  ],
  ['RESOLVE', { actionId: 'resolve_incident', actionValue: 'resolve', label: 'Resolve' }],
  [
    'TAKE_COMMAND',
    { actionId: 'take_command_incident', actionValue: 'take_command', label: 'Take command' },
  ],
] as const);

const SLACK_VALUE_TO_KIND: ReadonlyMap<string, ChatOpsActionKind> = new Map([
  ['ack', 'ACKNOWLEDGE'],
  ['assign_me', 'ASSIGN_SELF'],
  ['resolve', 'RESOLVE'],
  ['take_command', 'TAKE_COMMAND'],
] as const);

export function slackContractForKind(
  kind: ChatOpsActionKind
): { actionId: string; actionValue: string; label: string } | null {
  return KIND_TO_SLACK.get(kind) ?? null;
}

export function kindForSlackValue(value: string): ChatOpsActionKind | null {
  return SLACK_VALUE_TO_KIND.get(value) ?? null;
}

export function isSlackSupportedKind(kind: string): boolean {
  return (
    kind === 'ACKNOWLEDGE' ||
    kind === 'ASSIGN_SELF' ||
    kind === 'RESOLVE' ||
    kind === 'TAKE_COMMAND' ||
    kind === 'ASSIGN_TO_ME'
  );
}

/** The "More actions" overflow on incident cards; its options open a Slack modal. */
export const SLACK_MORE_ACTIONS_ACTION_ID = 'incident_more_actions';
export type SlackModalAction = 'add_responder' | 'reassign';
export const SLACK_MODAL_ACTIONS: readonly SlackModalAction[] = ['add_responder', 'reassign'];
/** The card's Reopen button; like the overflow, it opens a modal (optional reason) instead of acting. */
export const SLACK_REOPEN_ACTION_ID = 'reopen_incident';
/** Actions confirmed in a modal and then run through the normal button path (actions route). */
export type SlackConfirmAction = 'reopen' | 'declare_major' | 'stand_down_major';
export const SLACK_CONFIRM_ACTIONS: readonly SlackConfirmAction[] = [
  'reopen',
  'declare_major',
  'stand_down_major',
];
/** Overflow options handled by the update module (src/lib/slack/update-actions.ts). */
type SlackUpdateAction = 'update_details' | 'status_update';

/**
 * Overflow element for an open incident (counts as one element of the actions block). `major` adds
 * Declare major / Stand down; callers that do not know the incident's major state leave it out.
 */
export function moreActionsOverflow(incidentId: string, major?: boolean) {
  const option = (
    text: string,
    action: SlackModalAction | SlackUpdateAction | SlackConfirmAction
  ) => ({
    text: { type: 'plain_text', text },
    value: JSON.stringify({ action, incidentId }),
  });
  return {
    type: 'overflow',
    action_id: SLACK_MORE_ACTIONS_ACTION_ID,
    options: [
      option('Add responder', 'add_responder'),
      option('Reassign', 'reassign'),
      option('Update details', 'update_details'),
      option('Post status update', 'status_update'),
      // Slack allows five options; the card is shared, so the permission is checked on submit.
      ...(major === undefined
        ? []
        : [
            major
              ? option('Stand down major incident', 'stand_down_major')
              : option('Declare major incident', 'declare_major'),
          ]),
    ],
  };
}
