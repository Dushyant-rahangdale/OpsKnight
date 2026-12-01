---
title: Escalate an incident
order: 6
description: Escalate to the next level, page a person, team or on-call schedule without reassigning, or switch the escalation policy, from the web, mobile, Slack, Teams, the API or MCP.
type: how-to
product_area: escalation
audience: [responder, administrator]
reader:
  status: READER_COMPLETE
  task: Escalate an open or acknowledged incident, page extra responders, or move it to another escalation policy, and verify who was paged.
  evidence: [docs/v2.3.0/assets/incident-detail-redesign.png]
verification:
  level: test
  verified_at: 2026-11-30
  evidence:
    - src/lib/escalation/authorization.ts
    - src/lib/escalation/manual-target.ts
    - src/lib/escalation/responder-page.ts
    - src/lib/escalation/policy-switch.ts
    - src/lib/escalation/preview.ts
    - src/components/incident/detail/EscalateIncidentDialog.tsx
    - src/app/api/v2/incidents/[id]/escalate/route.ts
    - src/app/api/v2/incidents/[id]/escalation-preview/route.ts
    - tests/lib/escalation/authorization.test.ts
    - tests/lib/escalation/manual-commands.test.ts
    - tests/lib/escalation/preview.test.ts
    - tests/unit/api-v2-escalation-commands.test.ts
---

# Escalate an incident

![Incident detail with the active escalation state](/docs/v2.3.0/assets/incident-detail-redesign.png)

Manual escalation is one command that every surface uses: the web and mobile incident page, Slack, Microsoft Teams, the REST API, MCP and Squire. It does one of three things:

| Choice                                      | What happens                                                                                                                                                                                     | Who owns the incident afterwards                 |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------ |
| **Escalate to next level**                  | The pending step of the incident's escalation policy pages now, without waiting out its delay.                                                                                                   | Unchanged.                                       |
| **Page a person, team or on-call schedule** | Those people are paged through the same channels, quiet-hours rules and delivery tracking as a policy step, and they follow the incident. For a schedule, whoever is on call right now is paged. | Unchanged. Use **Reassign** to change the owner. |
| **Switch escalation policy**                | The incident moves to another escalation policy and escalation restarts at level 1 of that policy.                                                                                               | Unchanged.                                       |

You are never paged by your own request: if you are on the team or schedule you page, everyone else on it is paged.

## Prerequisites

- **Escalate to next level** works on an **Open** or **Acknowledged** incident. On an acknowledged incident the acknowledgement is withdrawn first (the timeline says so), and then the pending level pages. Snoozed and suppressed incidents resume escalation on their own.
- **Page** and **Switch escalation policy** work on any incident that is not resolved.
- **Escalate to next level** needs escalate access to this incident (`incident.escalate.scoped` or broader). Anyone the incident currently pages may also escalate it.
- **Page** and **Switch escalation policy** also need manage access to the incident. Switching also needs permission to read escalation policies. Without it, the dialog offers only **Escalate to next level**.
- Each person can send at most 20 pages to people, teams or schedules in 10 minutes.
- A person you page must be an active responder. Stakeholders are never paged.

## Escalate from the incident page (web and mobile)

1. Open the incident and select **Escalate** on the command bar. On a phone it is on the bottom bar.
2. Choose **Escalate to next level**, **Page a person / team / on-call schedule**, or **Switch escalation policy**, and pick the target.
3. Read the preview. It shows the level (for example **Level 2 of 3 (Payments primary)**, or **Level 2 of 3 (Payments primary), 1 repeat left** when the policy [repeats](../escalation/retries-delays.md#repeat-the-policy)), each person who will be paged with the channels they will get, channels held back by quiet hours, and anyone who cannot be reached. If nobody would be paged, the preview says why and **Escalate** stays disabled.
4. Select **Escalate**. The result tells you who was paged, or why nobody was: **No further escalation levels** when the policy is exhausted, **This incident has no escalation policy to advance**, or **Nobody is on call for … right now** for a schedule gap.

A double click or a retried request pages once: the dialog sends one request key per confirmation.

## Escalate from Slack or Microsoft Teams

- **Slack:** **Escalate** on the incident card (open or acknowledged incidents) fires the next level. `/incident page @person`, `/incident page team:<name>` and `/incident page schedule:<name>` page responders without reassigning. **More actions → Add responder** pages the person you pick; picking yourself only follows the incident.
- **Teams:** **Escalate** on the incident card fires the next level.

Both reply with the real outcome, for example _Escalated to level 2: paged “SRE” (3 people)._ or _No further escalation levels: the escalation policy is exhausted._

## Escalate from the API or MCP

`POST /api/v2/incidents/{id}/escalate` takes an optional body. With no body it fires the next level, as before.

```json
{ "target": { "type": "SCHEDULE", "scheduleId": "sch_123" } }
```

`target.type` is `NEXT_LEVEL`, `USER` (`userId`), `TEAM` (`teamId`), `SCHEDULE` (`scheduleId`) or `POLICY` (`policyId`). The response keeps its fields and adds `target`, `unacknowledged` and `message`, the outcome in one sentence. Send an `Idempotency-Key`; a retry with the same key replays the first result, and the same key with a different target is rejected with `IDEMPOTENCY_KEY_CONFLICT`.

`GET /api/v2/incidents/{id}/escalation-preview?targetType=TEAM&targetId=team_123` returns who that request would page, without paging anyone. In MCP these are `incident_escalate` and `incident_escalation_preview`. `GET /api/v2/incidents/{id}/available-actions` lists `escalateIncident` while the incident is open or acknowledged.

## Verify the result

1. The incident timeline shows the request: _Manual escalation requested by …_ for the next level, _Paged SRE (3 people) (requested by …)_ for a page, or _Escalation policy switched from … to … by …_ for a switch.
2. The audit log has one `incident.escalation.requested` row with the source and target.
3. Notification history shows the pages; check their delivery status rather than assuming delivery.
4. For a switch, the **Escalation** field shows level 1 of the new policy. An acknowledged, snoozed or suppressed incident keeps its state, and escalation restarts at level 1 of the new policy when it is open again.

## What OpsKnight does

- **Next level** is fenced by the incident's escalation generation: if somebody acknowledges or resolves the incident while the request is running, nothing is paged.
- **Page** writes the pages durably in the same transaction as the timeline entry and the follower records, then delivers them. A page to an acknowledged incident is still delivered; only resolving the incident cancels undelivered pages, and a paged person's delayed personal-rule steps (for example "call me after 5 minutes") stop once the incident is acknowledged, snoozed or suppressed. Paged people become followers only if they can already see the incident. On a private incident, people who cannot see it are not paged; if that leaves nobody, the page is refused.
- The preview shows channels and quiet hours only for people in your teams (or everyone, if you can read all users).
- **Switch policy** pins the incident to the chosen policy the same way an automation route does, so later edits to the service's default policy do not move it back. The old run's pending jobs are retired.

## Troubleshooting

### Escalate is unavailable

The incident is resolved, snoozed or suppressed, or you do not have escalate access to it. If only **Escalate to next level** is offered, you do not have manage access to the incident. On Slack and Teams, your chat account must be linked to an active OpsKnight user.

### Nobody was paged

Read the preview or the reply: an exhausted policy, a schedule gap, a team with nobody else on it, or recipients with no reachable channel. Page a person or schedule directly, or switch to a policy that reaches someone.

### Undo an escalation

A sent page cannot be recalled. Tell the people paged by mistake, and correct the incident state (acknowledge, reassign or resolve) to match reality.

## Related guides

- [Configure an escalation policy](../escalation/configure-policy.md)
- [Acknowledge an incident](acknowledge.md)
- [Assign an incident](assign.md)
- [Inspect notification delivery](../notifications/inspect-delivery.md)
- [Incident response](../../concepts/incident-response.md)
