---
title: Use Microsoft Teams incident actions
order: 7
description: Act on OpsKnight incidents from verified Adaptive Cards.
type: how-to
product_area: chatops
audience: [responder]
reader:
  status: READER_COMPLETE
  task: Perform and verify an incident action from a Teams Adaptive Card.
verification:
  level: test
  verified_at: 2026-09-28
  evidence:
    [
      src/app/api/microsoft-teams/messages/route.ts,
      src/lib/microsoft-teams/auth.ts,
      tests/lib/microsoft-teams-actions.test.ts,
      tests/lib/microsoft-teams-cards.test.ts,
    ]
---

# Use Microsoft Teams incident actions

## Before you begin

Install Teams, map a service destination, and trigger a synthetic incident.

Adaptive Card actions enter through the Bot messaging endpoint. OpsKnight
validates the Bot token, tenant, trusted service URL, installation, destination,
action schema, identity, and product authorization before applying a command.

The normal incident card gives responders the incident status, service,
urgency, assignee, priority, description, and creation time in one view.

![Normal OpsKnight incident Adaptive Card in Microsoft Teams showing the incident status, service, urgency, assignee, and priority](/docs/v2.3.0/assets/teams-incident-card.png)

## Open the feature

Open the current incident Adaptive Card in its routine service destination or incident war-room channel.

## Configure the action

Confirm the incident, current status, service, urgency, assignee, and priority. Choose only an action that reflects the real operational state. Complete [identity linking](./identity-linking) before a user-attributed action.

## Complete the action

1. Open the incident Adaptive Card.
2. Choose an action available to your responder role.
3. Complete identity linking if prompted.
4. Confirm the OpsKnight timeline and all destination cards converge.

## What OpsKnight does

OpsKnight applies the same authorization and lifecycle transition as the UI, records the actor/timeline, applies escalation/notification effects, and reconciles all card projections. A stale or concurrent action is evaluated against current state.

A resolved incident's card offers only **Reopen** (and the link to the incident). Open it, add an optional reason (up to 500 characters) and select **Reopen incident**. Reopening needs the incident manage permission on that incident. Escalation starts again from the first level and responders get an **Incident Reopened** notification. If someone already reopened it, Teams tells you so instead of reopening it twice. A card in an archived war room offers no actions; use the service channel card or the incident page.

An open or acknowledged incident's card also offers **Declare major incident** to people who may manage it. It raises urgency and priority, opens a war room where allowed and notifies every watcher; see [Major incidents](../../../guides/incidents/major-incidents.md). If the incident is already major, Teams says so. Standing a major incident down is done on the incident page, in Slack or through the API.

## Verify it worked

After acknowledging, assigning, escalating, resolving or reopening, verify the authoritative OpsKnight status, actor, timeline, escalation effect, and all cards. Preserve activity ID/service URL when reporting failure, but never credentials/tokens.

## Change or undo the action

Do not edit the Teams post to imply a state change. Use supported OpsKnight lifecycle/follow-up action to correct state or add context.

## Troubleshooting

**Identity prompt repeats:** relink the matching active responder account.

**Forbidden:** check tenant/installation/destination validation, user mapping, product role/scope, and current state.

**Teams times out:** inspect OpsKnight incident and operation before retrying; the action may already have applied.

## Next steps

- [Configure war rooms](./war-rooms)
- [Troubleshoot Teams](./troubleshooting)
