---
title: Assign an incident
order: 5
description: Assign, reassign, or unassign an incident without confusing ownership with acknowledgement.
type: how-to
product_area: incidents
audience: [responder, administrator]
reader:
  status: READER_COMPLETE
  task: Assign, reassign, or unassign an incident and verify ownership.
  evidence: [docs/v2.3.0/assets/incident-detail-redesign.png]
verification:
  level: source
  verified_at: 2026-11-30
  evidence:
    - src/components/incident/AssigneeSection.tsx
    - src/app/(app)/incidents/actions.ts
    - src/lib/incidents/assignment.ts
    - src/lib/oncall-handoff.ts
    - src/lib/incidents/engagement.ts
---

# Assign an incident

![Incident detail with assignee, service, priority, and response controls](/docs/v2.3.0/assets/incident-detail-redesign.png)

Assignment records who is responsible for coordinating the incident. An incident can be assigned to one active user, one existing team, or nobody. User and team assignments are mutually exclusive.

Assignment does not acknowledge the incident, stop escalation, or prove that the assignee has seen it. Use acknowledgement separately when a responder accepts the response.

Every surface (the incident page, the incident list, REST v2 and MCP, Slack, Microsoft Teams, Squire and the on-call shift handoff) uses the same assignment rules:

- Choosing the owner the incident already has changes nothing: no timeline entry, notification or audit row.
- A resolved incident cannot be reassigned. Reopen it first; the reopen dialog can set the new owner in the same step.
- The new owner is notified, but not when you assign the incident to yourself. Team members are notified unless they turned off team notifications.
- The previous assignee gets an in-app notice that they were unassigned. It never pages them, and it is skipped when they made the change themselves.

## Before you begin

You need incident management permission on this incident: responder-level access, or a relationship to the incident (assigned to you, paging you, or owned by one of your teams) where your role allows it. Confirm that you can view the incident and that the intended assignee is operationally responsible for its service or current workstream.

Choose the assignment type deliberately:

- Assign a **user** when one named responder owns coordination.
- Assign a **team** when the queue or functional group owns coordination and an individual has not yet accepted it.
- Leave it **unassigned** only while it is genuinely awaiting triage. Active, urgent incidents should not remain unassigned merely because escalation is also running.

Only active users are eligible. A team must still exist. Assignment does not bypass private-incident visibility or service-scope rules, so verify the chosen owner can open the incident.

## Open the feature

Open **Incidents → select the incident** and locate the **Assignee** field in the **Details** card at the top of the right-hand column (along the bottom of the title card on narrower screens). On a phone, open **Incident details & assignment**.

## Configure and assign a user or team

1. Open the incident detail page.
2. Locate **Assignee**.
3. Open the assignee picker.
4. Search for and select one active user or one team.
5. Apply the change once.
6. Wait for the saved owner to appear before closing the page.

Selecting a user clears any previous team assignment. Selecting a team clears any previous user assignment.

## Verify the assignment

Confirm:

1. The **Assignee** field in the title card shows the intended owner.
2. The timeline names the previous owner, the new owner and who made the change, for example "Reassigned from Alice to Bob by Carol", "Reassigned from team Payments to Bob by Carol" or "Unassigned (was Bob) by Carol".
3. The assignee can open the incident, including when it is private.
4. The response status remains correct. If ownership was accepted, acknowledge separately.
5. Any active war room or supported ChatOps representation eventually shows the new owner.

Use the incident page as the source of truth. Provider cards may update asynchronously.

## Reassign during an active response

Reassignment changes the recorded owner immediately, so coordinate the handoff before saving it:

1. Tell the incoming responder or team why ownership is moving.
2. Add a concise note on the **Notes** tab covering current impact, actions completed, remaining risk, and the next decision.
3. Change the assignee.
4. Confirm the new owner can access the incident and accepts the handoff.
5. Leave acknowledgement unchanged unless the lifecycle itself needs to return to open.

Do not unacknowledge solely to change the owner. Acknowledgement records that response began; assignment records who owns it now.

## Remove the assignment

Unassign only when removing an incorrect owner or returning the incident to explicit triage:

1. Open the assignee picker.
2. Choose the option to clear the assignment.
3. Apply the change.
4. Confirm both user and team assignment are empty and the timeline records the change.

Unassignment can also update connected war-room projections. It does not stop escalation, resolve the incident, or notify a replacement automatically. The person you removed gets an in-app notice. For an active incident, identify the next owner as part of the same operational handoff.

## Troubleshooting

### A user does not appear

Confirm the account is active. Deactivated users cannot receive a new assignment. Also verify your search text and whether policy or scope prevents the intended workflow.

### A team does not appear

Confirm the team still exists and reload the incident. If the team was recently created or renamed, verify it in team administration before retrying.

### The change is rejected

Refresh the incident and check whether another responder changed its state or owner. The incident page sends the owner it showed you; if someone else changed the owner in the meantime, the change is refused instead of overwriting theirs. REST v2 and MCP callers get the same check by sending `expectedAssigneeId` (`null` for unassigned), which returns `409` on a mismatch. A resolved incident is also refused with `409`: reopen it first. Confirm your effective permission and incident scope. Do not use repeated submissions to overwrite a legitimate concurrent handoff.

### The new owner cannot open the incident

Assignment is not an access grant. Check private visibility, service scope, team membership, and role permissions. Reassign to an eligible responder if access cannot be corrected promptly.

### The incident is assigned but still escalating

That is expected until someone acknowledges it or another lifecycle action completes the escalation generation. Assignment alone does not signal response acceptance.

When you reassign an open incident that is still escalating, escalation continues from the same step, but the next page waits at least that step's delay from the moment of the handoff (or keeps the later time already scheduled). The new owner gets a chance to acknowledge before the next level is paged, and nobody is paged twice instantly. Acknowledged, snoozed, suppressed or finished escalations are not changed by a reassignment.

## Shift handoff

When an on-call shift rotates, open (unacknowledged) incidents owned by the responder who left the schedule move to the incoming responder through the same assignment command. The timeline reads "Reassigned from Alice to Bob by Shift rotation ("Primary")". An incident that was acknowledged or reassigned in the meantime is left alone. The incoming responder also gets the handoff digest (in-app, and by email unless they turned email notifications off).

### Slack or Teams shows the old assignee

Refresh the canonical incident page first. If it is correct, inspect provider delivery or projection health and wait for the card update; do not churn the assignment to force a visual refresh.

## Related guides

- [Acknowledge an incident](acknowledge.md)
- [Escalate an incident](escalate.md)
- [Incident lifecycle](../../concepts/incidents.md)
- [Teams and ownership](../../concepts/teams.md)

## What OpsKnight does

OpsKnight stores either one user assignment, one team assignment, or no assignment and records the change in incident state/timeline. Assignment does not acknowledge the incident or stop escalation. Changes from the incident page, the incident list (bulk), REST v2, Slack and Teams each write one audit log entry (`incident.reassigned` or `incident.assigned`) with the previous and new owner.
