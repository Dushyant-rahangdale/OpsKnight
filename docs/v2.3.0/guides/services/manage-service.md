---
title: Create and manage a service
description: Create a service, assign ownership and response settings, verify integrations, and safely retire it.
type: how-to
product_area: services
audience: [administrator, responder]
reader:
  status: READER_COMPLETE
  task: Create, configure, verify, and retire an OpsKnight service.
  evidence: [docs/v2.3.0/assets/services.png]
verification:
  level: source
  verified_at: 2026-10-02
  evidence:
    - src/app/(app)/services/page.tsx
    - src/app/(app)/services/[id]/page.tsx
    - src/app/(app)/services/[id]/settings/page.tsx
    - src/app/(app)/services/[id]/notifications/page.tsx
    - src/app/(app)/services/[id]/integrations/page.tsx
    - src/components/service/ServiceIncidentHygieneSettings.tsx
    - src/lib/incidents/auto-resolve.ts
    - src/lib/incidents/update-reminder.ts
    - src/lib/incidents/recurrence.ts
---

# Create and manage a service

![Services with ownership and operational state](/docs/v2.3.0/assets/services.png)

## Before you begin

Identify the service owner/team, escalation policy, notification destinations,
integration sources, and retirement requirements. You need service-management
permission.

## Open the feature

Open **Services**. Select an existing service or choose **Create service**.

## Configure the service

1. Enter a unique, recognizable name and useful description.
2. Assign the responsible team and verify membership/lead coverage.
3. Attach the tested escalation policy and verify its steps target the intended
   on-call schedule. A service does not attach a schedule directly.
4. Open **Notifications** and configure provider destinations and routing.
5. Open **Integrations** or **Webhooks** and add only sources that belong to the
   service; send a synthetic test from each source.
   Outgoing webhooks must use HTTPS by default; the URL is checked when you save
   and again on every delivery, and private or internal network addresses are
   always refused. If you post to an internal tool without TLS, an administrator
   can allow `http://` URLs under **System Settings → Application URL → Outgoing
   webhooks** (the change is audited).
6. Configure Slack/Teams, Jira, status-page participation, and incident defaults
   where required by the operating model.
7. Save, reload, and open the service overview.

## Auto-resolve inactive incidents

Under **Settings → Incident lifecycle → Incident hygiene**, **Auto-resolve after inactivity** closes
incidents that nobody is working on. It is off by default; choose a window from
30 minutes to 7 days and select **Save**.

An incident is resolved when it is open or acknowledged and, for the whole
window, it had no new alert, no note, and no timeline entry (status change,
assignment, escalation, role change, runbook step and so on; SLA warning and
breach entries do not count). [Major incidents](../incidents/major-incidents.md),
incidents that are snoozed, suppressed or held by a maintenance window, and
incidents with a runbook execution still running, are never touched.

The incident is resolved by the system with resolution kind `AUTO_TIMEOUT` and
the timeline entry "Auto-resolved after 4 h of inactivity" (with your window).
Required custom fields do not block it, and the normal resolve notifications go
out. A background sweep runs every scheduler tick and resolves at most 100
incidents per tick; an incident that changes while the sweep is deciding is
left alone. The resolve time is the sweep time, which counts toward the
resolution SLA (see [Incident SLA](../../concepts/incident-sla.md)).

API v2 `POST /api/v2/services`, `PATCH /api/v2/services/{id}` and the MCP `createService`/`updateService` tools accept
`autoResolveAfterMinutes` (30 to 10080, or `null` to turn it off), and
`GET /api/v2/services/{id}` returns it.

## Remind the commander to post updates

**Settings → Incident lifecycle → Remind to post an update** keeps stakeholders
informed during big incidents. It is off by default; choose a window from 10
minutes to 4 hours (the API accepts 10 to 1440) and select **Save**.

While an incident on the service is open or acknowledged and has priority P1 or
P2, or is a [major incident](../incidents/major-incidents.md), OpsKnight checks for an update: a status page post linked to the incident
(including a draft) or an incident note. When neither has appeared for the
window (counted from the incident's creation when there is none):

- the incident commander gets an in-app "Incident update due" notification; when
  no commander is assigned, the assignee gets it instead;
- the incident's Slack or Microsoft Teams war room, if it has one, gets the
  message "Update due: no status update or note for 30 min".

It reminds once per window: after a reminder, the next one is due a full window
later unless an update arrives first, which restarts the clock. Other timeline
activity (acknowledging, reassigning, escalating) is not an update. The reminder
writes no timeline entry, so it never keeps an incident from auto-resolving.

This is separate from the workspace-wide Slack **Nudge when there is no update**
thread reply (see [Slack incident notifications](../../integrations/communication/slack/incident-notifications.md#reminders-in-the-thread)),
which applies to every incident and counts any human activity.

API v2 `POST /api/v2/services`, `PATCH /api/v2/services/{id}` and the MCP `createService`/`updateService` tools accept
`updateReminderMinutes` (10 to 1440, or `null` to turn it off).

## Recurring alerts: link or reopen

When an alert fires again after its incident was resolved, OpsKnight opens a
new incident by default and links it to the earlier one: the new incident shows
**Recurrence of** the old one's short id (such as `#GG5IE`; hover it for the
title) under its title, the old one shows **Recurred as** the new one, and both
timelines record the link. The link is made when the
earlier incident on the same service and dedup key resolved within the last 24
hours. Incidents created by hand or through the API with a dedup key are linked
the same way.

**Settings → Incident lifecycle → Reopen on a repeat alert** switches the service
to reopening instead. It is off by default; choose a window from 5 minutes to
24 hours (the API accepts 1 to 1440 minutes) and select **Save**. When the same
alert fires within that window of the resolve, the resolved incident is
reopened, the new alert is attached to it, and escalation restarts from the
first step, so its responders are paged again. Outside the window the default
link applies.

Neither applies when:

- the service is in a maintenance window, or the new alert is flapping, or a
  resolve for the same alert is still buffered (the normal rules decide);
- the earlier incident was held by a maintenance window or by noise or
  flapping suppression at any point; it paged nobody, so it is not revived or
  referenced.

A manual report with the same dedup key still reopens an incident resolved in
the last 30 minutes, whatever this setting says.

API v2 `POST /api/v2/services`, `PATCH /api/v2/services/{id}` and the MCP `createService`/`updateService` tools accept
`autoReopenWindowMinutes` (1 to 1440, or `null` to turn it off).

## How service ownership works

Service scope controls incident routing and is reused by reports, dashboards,
integrations, teams, and status communication. Changing its team or policy
affects future routing; it does not rewrite historical incident ownership.

Only administrators can move a service to a different team, or clear its team,
from service settings; this is the same rule as assigning services from the team
page. Anyone else who can edit the service must keep its current team, and a
change is refused with "Unauthorized. Only administrators can move a service
between teams." API v2 `PATCH /api/v2/services/{id}` and the MCP `updateService`
tool follow the same rule: a non-administrator who sends a different `teamId` for
a service that already has a team gets `403 AUTHORIZATION_DENIED`, even when the
key's user belongs to both teams.

## Service intelligence

Users with the `intelligence.read` permission see an **Intelligence** tab on the
service page (shareable as `/services/<id>/intelligence`). It shows SLO burn,
dependencies, alert quality, recent changes, noise controls, recurring
problems, grouping mode and learned facts for that service. Responders do not
see the tab while both alert grouping and noise control are off for the
service; users who can manage intelligence always see it. Users with
`intelligence.manage` can approve or reject suggested dependencies from the tab.
The team page shows matching tiles for AI usage against budget and noise load;
they are hidden when there is nothing to report.

When the global intelligence switch is on, a newly created service starts with
its own alert-grouping policy in **Shadow** mode. Shadow only measures what
grouping would do; it does not change incidents. Service creation never fails
because of this step, and a global policy that already suggests or acts is not
downgraded. See [Services, teams and dashboards](../intelligence/services-teams-and-dashboards.md).

## Verify the service

Send a controlled test alert. Confirm it creates or updates the expected
incident, selects the intended policy/on-call responder, reaches every intended
destination once, and is visible to the correct team.

## Remove or retire a service

Stop inbound sources first, remove destinations/secrets, preserve required
incident and audit history, and reassign dependent objects. Delete only after
dependency warnings are resolved and retention policy permits it.

## Troubleshooting

- **Wrong responder:** inspect attached policy, schedule coverage, and overrides.
- **No notification:** separate ingestion, routing, queue, provider, and destination state.
- **Test creates duplicates:** verify integration deduplication key and service mapping.
- **Cannot edit/delete:** confirm permission, ownership, and dependent objects.

## Next steps

- [Manage a team](../teams/manage-team)
- [Configure escalation](../escalation/configure-policy)
- [Configure notification routing](../notifications/configure-routing)
