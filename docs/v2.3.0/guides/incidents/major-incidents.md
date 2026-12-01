---
title: Major incidents
order: 7
description: Declare a major incident, what changes when you do, and how to stand it down.
type: how-to
product_area: incidents
audience: [responder, administrator]
verification:
  level: source
  verified_at: 2026-11-30
  evidence:
    - src/lib/incidents/major.ts
    - src/components/incident/detail/MajorIncidentDialog.tsx
    - src/app/api/v2/incidents/[id]/major/route.ts
    - src/lib/chatops/slash-commands.ts
    - src/lib/microsoft-teams/invoke.ts
    - src/lib/incidents/auto-resolve.ts
    - src/lib/incidents/update-reminder.ts
---

# Major incidents

Declare a major incident when an outage needs everyone's attention: a wide customer impact, a
security event, or anything leadership must hear about now. Declaring is reversible.

## What declaring does

In one change, OpsKnight:

- marks the incident **Major incident** (a red badge under the title, and `majorDeclaredAt` in
  the API);
- raises urgency to **High** and priority to **P1** when they are lower, with the usual timeline
  entries and war-room messages;
- opens a Slack or Microsoft Teams war room when your workspace's war-room settings allow one for
  the incident, or restores an archived one;
- sends a **Major Incident Declared** notification to the assignee, the assigned team, the
  service team and every watcher, executives and stakeholders included (they normally hear only
  about new and resolved incidents). The person who declared it is not notified;
- optionally makes the declarer the [incident commander](./incident-roles);
- writes a timeline entry ("Declared a major incident by Dana") and one audit record.

While an incident is major it is never [auto-resolved](../services/manage-service.md#auto-resolve-inactive-incidents),
and the [update reminder](../services/manage-service.md#remind-the-commander-to-post-updates)
applies whatever its priority.

## Who can declare

Anyone who may manage the incident: its assignee, members of the assigned or service team, people
it pages, its role holders, and Responders and Admins. Naming a commander follows the
[role rules](./incident-roles#who-can-change-roles). A resolved incident cannot be declared; reopen
it first.

## Declare or stand down

- **Web and mobile:** open the incident, choose **More incident actions** (⋯) → **Declare major
  incident**, tick **Take the incident commander role** if you are leading, and confirm. The same
  menu offers **Stand down major incident**.
- **Slack:** in the war-room channel, `/incident major` declares and `/incident major off` stands
  down.
- **Microsoft Teams:** select **Declare major incident** on the incident card; once it is
  major, the card offers **Stand down major incident** instead.

Standing down clears the major mark and lets the incident auto-resolve again; priority and
urgency stay as they are (the confirmation says so), so lower them yourself if the incident no
longer warrants P1 and High. On the web the dialog closes with a confirmation once the page has
refreshed. Declaring an incident that is already major, or standing down one that
is not, changes nothing.

## Find major incidents

The incident list marks major incidents with a red **Major** badge. Select the **Major only**
chip to list just those (`/incidents?major=true`); `GET /api/v2/incidents?major=true` does the
same over the API.

## API and MCP

| Operation                                   | REST v2                               | MCP                    |
| ------------------------------------------- | ------------------------------------- | ---------------------- |
| Declare (`{ "commanderUserId": "…" }` opt.) | `POST /api/v2/incidents/{id}/major`   | discoverable operation |
| Stand down                                  | `DELETE /api/v2/incidents/{id}/major` | discoverable operation |

Both need an `Idempotency-Key` and the `incidents:write` scope, and return
`{ incidentId, major, majorDeclaredAt, changed, commanderUserId }`. In MCP, call them through
`call_operation` (`declareMajorIncident`, `standDownMajorIncident`).
