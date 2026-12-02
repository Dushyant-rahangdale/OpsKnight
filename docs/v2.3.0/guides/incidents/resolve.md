---
title: Resolve an incident
order: 7
description: Close active response with an auditable resolution record, and reopen the incident when the problem comes back.
type: how-to
product_area: incidents
audience: [responder, administrator]
reader:
  status: READER_COMPLETE
  task: Resolve an incident with evidence and reopen it when the condition returns.
  evidence:
    [
      docs/v2.3.0/assets/incident-acknowledged-redesign.png,
      docs/v2.3.0/assets/incident-timeline-redesign.png,
    ]
verification:
  level: test
  verified_at: 2026-09-29
  evidence:
    - src/components/incident/ResolveIncidentModal.tsx
    - src/components/incident/detail/actions.ts
    - src/lib/incidents/lifecycle.ts
    - src/lib/incidents/operator-lifecycle.ts
    - src/lib/incidents/reopen.ts
    - src/components/incident/detail/ReopenIncidentDialog.tsx
    - tests/lib/incidents/reopen.test.ts
    - tests/docs/journeys/incident-lifecycle.spec.ts
    - tests/api/incident-patch-lifecycle.test.ts
    - tests/lib/incidents/rest-patch.test.ts
---

# Resolve an incident

![Incident response controls before resolution](/docs/v2.3.0/assets/incident-acknowledged-redesign.png)

Resolve an incident only after service health is restored or the triggering condition is conclusively no longer actionable. Resolution ends active response and escalation, but preserves the timeline, first-response measurements, and prior lifecycle history.

## Prerequisites

Before resolving, confirm:

- The mitigation or permanent fix has been verified using service-level evidence.
- Monitoring has remained healthy for the observation period your team requires.
- The current owner and relevant responders agree that active response can end.
- Required incident custom fields are complete. Human/operator resolution is blocked when required values are missing.
- Important decisions, customer impact, and remaining risks are in the timeline.
- Follow-up work has an owner, preferably as an action item rather than hidden in the resolution note.

You need responder-level incident management access or broader authorization.

## Open the feature

Open **Incidents → select the incident**. **Resolve** is on the right of the action bar, under the incident's title card. On a phone it is in the bar fixed to the bottom of the screen (**Resolve incident**) once the incident is acknowledged.

## Configure and resolve the incident

1. Open the incident and review its latest **Timeline** entries, status, assignee, and response health.
2. Select **Resolve**.
3. Enter a resolution note from 10 to 1,000 characters.
4. State what recovered, what action caused or confirmed recovery, and any known remaining risk. Avoid unsupported root-cause conclusions; a postmortem can refine them later.
5. Select **Resolve Incident** in the dialog once and wait for the page to update.

A useful note is specific: `Rolled back checkout-api release 2026.09.29.2; 5xx rate returned below 0.2% for 20 minutes. Follow-up tracks the invalid cache configuration.`

## Verify resolution

Confirm:

1. Status is **Resolved** and the resolution timestamp is present.
2. The resolution summary shows the note and actor.
3. The timeline contains the terminal event.
4. The **Escalation** field in the **Details** card shows **Completed** and no next escalation is scheduled for the old generation.
5. First acknowledgement and other SLA history remain visible; resolution does not rewrite them.
6. Connected ChatOps, Jira, notification, postmortem, and status projections update as configured.
7. The **Postmortem** tab now appears on the incident, and the action bar offers **Create Postmortem** (or **View Postmortem** when one exists) in place of the response buttons.

Do not repeatedly resolve because a provider card is stale. Verify canonical state, then diagnose the projection.

## When the condition returns

Reopen the resolved incident instead of opening a new one when the same problem is back or it was closed too early. Reopening needs the incident manage permission on that incident (Responders and Admins).

- **Web and mobile:** on a resolved incident, select **Reopen** in the action bar (on a phone, in the bottom bar). Add an optional reason (up to 500 characters) and, optionally, pick a new owner (a person or a team). Leave **Assign to** on **Keep the current owner** to keep the assignment.
- **Incident list:** select incidents and choose **More** → **Reopen**, add an optional reason and confirm. Only the resolved incidents in the selection are reopened; the others are skipped and counted. **Status** → **Open** in the list no longer reopens resolved incidents: it skips them and says how many it skipped.
- **Slack:** select **Reopen** on the resolved incident card, or type `/incident reopen [reason]` in the war-room channel.
- **Microsoft Teams:** select **Reopen** on the resolved incident card and add an optional reason.
- **REST API and MCP:** `POST /api/v2/incidents/{id}/reopen` (MCP tool `incident_reopen`) with an optional `note` (the reason), and an optional `assigneeId` or `teamId`.
- **Squire:** ask Squire to reopen it. Squire proposes the reopen as a card, and nothing changes until you confirm.

Manual incident reports follow the service's reopen rule (**Settings → Incident lifecycle → Reopen on a repeat alert**, `autoReopenWindowMinutes`), the same rule as alert ingestion. With the rule on, a manual report with the same service and explicit deduplication key within that window reopens the recently resolved incident. With it off (the default), the report creates a new incident linked to the resolved one as a recurrence.

After a reopen, verify:

1. Status is **Open** and the timeline shows **Incident reopened by** _name_, followed by the reason when one was given.
2. Escalation starts again from the first level, with a new escalation generation. When the service has no escalation policy, or automation routes the incident to no escalation, the **Escalation** field shows **Completed** and nobody is paged.
3. The assignee, the assigned team, followers and the service team receive an **Incident Reopened** notification. The person who reopened it does not.
4. An archived war room is restored, whichever surface reopened the incident.
5. The earlier resolution, the timeline, the postmortem (and its link) and the first-acknowledgement SLA sample remain intact. The time the incident sat resolved does not count against its resolution SLA.

If two people reopen the same incident at once, it is reopened once. The second person is told it was already reopened. If someone acknowledged, snoozed or suppressed it in between, the second reopen is refused with a conflict; refresh and check the current state.

## Undo or correct a resolution

If the incident was resolved too early, reopen it (see [When the condition returns](#when-the-condition-returns)). If the resolution note is incomplete, preserve the original audit record and add corrective context to the timeline rather than rewriting history. Create a separate incident when the new event has a different operational identity.

## Troubleshooting

### Resolve is disabled

Make the resolution note at least 10 characters and no more than 1,000. If the note is valid, complete every required custom field and verify your permission and incident scope.

### Resolution conflicts with another update

Refresh and read the new state. Another responder may already have resolved, snoozed, suppressed, or otherwise changed the incident. Do not overwrite newer operational context without coordination.

### Notifications continue after resolution

Confirm the incident is resolved and its escalation generation completed. Then inspect queued jobs and delivery operations for stale or already-dispatched work. A notification that was handed to a provider before resolution cannot always be recalled.

### There is no Reopen button

**Reopen** appears only on a resolved incident, and only for people with the incident manage permission on it (Responders and Admins). Others see the postmortem action only. Do not change state by editing a provider message.

### Reopen says the incident changed

Someone acknowledged, snoozed or suppressed the incident after it was reopened elsewhere. Refresh the page and act on the current state.

### The incident reopened automatically

Compare the service, deduplication key, resolution time, and recent manual creation report. A manual report, like an alert, for the same service and key reopens the resolved incident only when the service's reopen window is on and the report falls inside it; otherwise it creates a new incident linked as a recurrence. Fix an overly broad key rather than repeatedly closing the incident.

### The incident resolved itself

A timeline entry "Auto-resolved after … of inactivity" and resolution kind `AUTO_TIMEOUT` mean the service has auto-resolve on inactivity turned on and nothing happened on the incident for that window. Reopen it if the work is not done, add a note while you investigate (any note restarts the window), or change the window under the service's **Settings → Incident lifecycle → Incident hygiene**. See [Create and manage a service](../services/manage-service.md#auto-resolve-inactive-incidents).

## Next steps

Communicate final status, reconcile any public status incident, review delivery failures, and decide whether a postmortem is required. Track remediation through owned action items with due dates.

See [Track incident action items](action-items.md), [Postmortem workflow](../../concepts/postmortem-workflow.md), and the [incident lifecycle](../../concepts/incidents.md).

## What OpsKnight does

OpsKnight validates required custom fields and current state, records the resolution actor/summary/timing, ends active escalation, and reconciles notifications/ChatOps/status projections while preserving history.
