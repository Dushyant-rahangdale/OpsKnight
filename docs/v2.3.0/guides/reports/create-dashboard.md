---
title: Create a dashboard
description: Create a dashboard from a ready-made one, from a sentence describing what you want, or from scratch, and verify it.
type: how-to
product_area: analytics
audience: [responder, administrator, operator]
reader:
  status: READER_COMPLETE
  task: Create and verify a saved dashboard.
verification:
  level: source
  verified_at: 2026-11-30
  evidence: ["src/app/(app)/reports/dashboards/page.tsx", "src/components/reports/DashboardsHub.tsx", "src/components/reports/AiDashboardBuilder.tsx", "src/lib/reports/ai-builder.ts", "src/lib/reports/dashboard-templates.ts", "src/app/(app)/reports/dashboards/templates/[templateId]/page.tsx", "src/components/reports/DashboardWorkspace.tsx"]
---

# Create a dashboard

## Before you begin

Creating a dashboard needs the `report.manage` capability, which the Auditor role does not have.
Dashboard numbers follow your access: creating a dashboard does not let you or anyone else see
more incidents, services or teams than before.

## Open the feature

Open **Analytics**, then the **Dashboards** tab (or **Dashboards** in the sidebar). The page shows
**Your dashboards**, **Shared with you**, **Ready-made dashboards**, a **Describe the dashboard
you want** box and **New dashboard**.

## Start from a ready-made dashboard

Ten ready-made dashboards cover common audiences:

| Dashboard              | For                      | Answers                                                                                |
| ---------------------- | ------------------------ | -------------------------------------------------------------------------------------- |
| Executive overview     | Leadership               | Reliability at a glance: volume, speed, SLA, uptime and customer impact.               |
| Operations command     | SRE & on-call leads      | What needs attention now: open load, escalation depth, hot services and noisy sources. |
| SLA & SLO              | Service owners           | SLA compliance, error budgets and the services at risk.                                |
| Business services      | Product & customer teams | Which business services were hurt, for how long, and what it cost.                     |
| On-call health         | Engineering managers     | Hours on call vs handling, off-hours pages and who carries the load.                   |
| Noise & AIOps          | Platform & SRE           | How much noise is absorbed before it reaches a person, and where it comes from.        |
| AI & automation        | Platform owners          | Squire insight coverage and acceptance, and runbook success.                           |
| Reliability learning   | Engineering leadership   | Postmortems, action items and what keeps coming back.                                  |
| Customer communication | Support & comms          | Status page reach, updates published and delivery health.                              |
| Platform usage         | Administrators           | AI assistant traffic over MCP, AI token use and automation volume.                     |

The gallery shows only the dashboards where most widgets would load for you; for example
**Platform usage** needs the Administrator role.

1. Select a ready-made dashboard. It opens with your own data, marked **Preview**. Nothing is
   saved yet.
2. Change the filters to check it answers your question.
3. Select **Use this dashboard**. OpsKnight saves a private copy owned by you, with the filters
   you set, and opens it in edit mode.
4. Rename it and change widgets if you need to (see
   [Manage a saved dashboard](./manage-dashboard)), then select **Save**.

## Describe the dashboard you want

1. In **Describe the dashboard you want**, type a sentence (up to 400 characters), for example
   `Weekly SLA and error budgets for the payments team`, or select one of the example prompts.
2. Select **Draft it**. OpsKnight shows a draft: a layout preview, the name, the widgets and any
   filters it picked (for example a team or a period).
3. Select **Create and edit** to save it as your dashboard and open it in edit mode, or
   **Discard** to try again.

Nothing is saved until you select **Create and edit**. The draft uses only metrics you are
allowed to see. When AI is off in the workspace, or the AI draft fails, OpsKnight suggests the
closest ready-made dashboard instead and labels it **Closest ready-made dashboard**.

## Configure a dashboard from scratch

1. Select **New dashboard**. OpsKnight creates an empty private dashboard called **Untitled
   dashboard** and opens it in edit mode.
2. Enter a **Dashboard name** that states the audience and decision, for example
   `Payments weekly reliability review`.
3. Select **Add widget**, pick metrics and arrange them as described in
   [Manage a saved dashboard](./manage-dashboard).
4. Set the filters you want saved with the dashboard.
5. Select **Save**.

## What OpsKnight does

Every way of creating a dashboard saves a **private** dashboard owned by you, with its widgets,
layout and filters. A copy of a ready-made dashboard is independent: later changes to the
ready-made dashboard do not change it. Widgets calculate from the viewer's access each time the
dashboard loads, so nothing is copied out of OpsKnight.

## Verify the result

Reload the page and confirm the name, widgets, layout and filters are still there. Return to
**Reports › Dashboards** and confirm the dashboard is listed under **Your dashboards**. A new
dashboard is **Private** until you [share it](./schedule-and-share).

## Delete or replace the dashboard

To undo creation, open the dashboard, open the **⋯** menu and select **Delete**. To start over
without losing the original, create and check the replacement first, then delete the old one.

## Troubleshooting

- **New dashboard and the describe box are missing:** you need `report.manage`.
- **A ready-made dashboard is missing from the gallery:** too many of its metrics need access you
  do not have.
- **The draft is a ready-made dashboard, not your description:** AI is off or did not answer;
  adjust the draft after creating it.
- **A widget is empty:** clear filters and widen the period, then see
  [Troubleshoot reports](./troubleshooting).

## Next steps

- [Read and filter the dashboard](./read-dashboard)
- [Manage widgets and layout](./manage-dashboard)
- [Dashboard metric catalog](./metric-catalog)
