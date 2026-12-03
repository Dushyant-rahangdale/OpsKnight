---
title: Reports and dashboards
description: Find the Reports overview, ready-made and custom dashboards, and scheduled deliveries in one place, and know who can do what.
type: concept
product_area: analytics
audience: [responder, administrator, operator]
reader:
  status: READER_COMPLETE
verification:
  level: source
  verified_at: 2026-11-30
  evidence: ["src/components/reports/ReportsNav.tsx", "src/app/(app)/reports/layout.tsx", "src/app/(app)/reports/page.tsx", "src/components/reports/DashboardsHub.tsx", "src/lib/reports/dashboards.ts", "src/lib/dashboard/legacy-api-guard.ts", "src/app/(app)/insights/page.tsx", "src/app/(app)/reports/executive/page.tsx"]
---

# Reports and dashboards

**Analytics** is where you look at how incidents, responders and services are doing. It has three
tabs:

- **Overview** (`/reports`) — the reliability overview with filters, comparison, metric
  definitions and CSV export. See [Use the Reports overview](../analytics/use-analytics). The
  [Business impact](../analytics/business-impact) report (`/reports/business-impact`) sits under
  this tab.
- **Dashboards** (`/reports/dashboards`) — your dashboards, dashboards shared with you, ten
  ready-made dashboards, and a way to describe a dashboard and get a draft.
- **Scheduled** (`/reports/schedules`) — dashboards delivered by email, Slack or Teams, weekly
  Overview emails, and (for administrators) the switch for public dashboard links.

The sidebar also has direct **Dashboards** and **Business impact** entries. A dashboard is not a
static export: every widget recalculates from the dashboard's filters and the viewer's access
each time it loads.

## What moved

- **Analytics is now Reports › Overview.** Old `/insights` links redirect to `/reports` with
  their filters, and `/insights/business-impact` redirects to `/reports/business-impact`.
- **Executive dashboards are now Dashboards.** Old `/reports/executive/<id>` links open
  `/reports/dashboards/<id>`; old template links open the matching ready-made dashboard.
- **Dashboard MTTA and MTTR are medians and p90**, the same as the Overview. They used to be
  averages. See [What changed](./metric-catalog#what-changed-medians-instead-of-averages).

## Choose the task

- [Create a dashboard](./create-dashboard) — from a ready-made dashboard, a description, or
  from scratch.
- [Read and filter a dashboard](./read-dashboard) — filters, drill-down, tables, refresh and
  empty states.
- [Manage a saved dashboard](./manage-dashboard) — edit the layout and widgets, save, duplicate,
  set a default, download, print and delete.
- [Schedule, share and present dashboards](./schedule-and-share) — access, scheduled delivery,
  read-only TV links and wallboard playlists.
- [Dashboard metric catalog](./metric-catalog) — every metric a widget can show and who can see
  it.
- [Use AI in Analytics](./use-ai) — ask Squire about the numbers on screen, summarise a
  dashboard, AI summaries in scheduled reports, and the Unusual this week note.
- [Troubleshoot reports](./troubleshooting) — missing dashboards, empty widgets, denied access
  and failed saves.

For the measurement model, read [Analytics](../../concepts/analytics).

## Access model

The **Dashboards** tab lists **Your dashboards** and **Shared with you**: dashboards someone
shared with one of your teams or with everyone in the workspace. A private dashboard is
available only to its owner. Opening a dashboard you cannot access shows the not-found page
rather than revealing it. Only the owner can change, share or delete a dashboard.

Viewing reports and dashboards needs `report.read`. Creating, editing, sharing, scheduling and
deleting them (in the console and through the API, including `reports:write` API keys and MCP)
needs `report.manage`. The built-in Admin, Responder and User roles have both; the Auditor role
is read-only, so the create, edit, share and delete controls are hidden for auditors and the API
refuses those calls. The Overview's **Export CSV** and the CSV link in scheduled emails need
`report.export`.

Some metrics need more than `report.read` (runbook, status page or administrator access). See
[Who can see a metric](./metric-catalog#who-can-see-a-metric).

The older dashboard routes, `/api/dashboards` and `/api/dashboards/{id}`, apply the same rules.
Reading (`GET`) needs `report.read`; creating, changing and deleting (`POST`, `PUT`, `DELETE`)
needs `report.manage`; a caller without it gets `403`. Each user is limited to 120 reads and 30
writes per minute, and a request over the limit gets `429` with a retry delay. Every create,
update and delete is written to the audit log as `dashboard.created`, `dashboard.updated` or
`dashboard.deleted` with the acting user.
