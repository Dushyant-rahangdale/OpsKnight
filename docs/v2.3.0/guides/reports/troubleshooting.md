---
title: Troubleshoot reports and dashboards
description: Diagnose missing, empty, inaccessible, unsaved, unscheduled or unshareable dashboards.
type: troubleshooting
product_area: analytics
audience: [responder, administrator, operator]
reader:
  status: READER_COMPLETE
  task: Restore a reports or dashboard workflow.
verification:
  level: source
  verified_at: 2026-11-30
  evidence: ["src/lib/reports/dashboards.ts", "src/components/reports/DashboardWorkspace.tsx", "src/lib/reports/resolve.ts", "src/lib/reports/schedules.ts", "src/lib/reports/share-links.ts", "src/app/(app)/insights/page.tsx", "src/app/(app)/reports/executive/page.tsx"]
---

# Troubleshoot reports and dashboards

## Analytics or an old dashboard link moved

Analytics is now **Reports › Overview** (`/reports`), and executive dashboards are now
**Reports › Dashboards** (`/reports/dashboards`). Old `/insights`, `/insights/business-impact`
and `/reports/executive/...` links redirect automatically. Update bookmarks to the new address.

## A dashboard is missing

- **Not under Your dashboards:** that list holds dashboards you own. Dashboards shared with your
  team or the whole workspace are under **Shared with you**.
- **Not found when opening a link:** the dashboard was deleted, or it is private or shared with a
  team you are not in. OpsKnight shows not found in both cases on purpose. Ask the owner to
  [share it](./schedule-and-share).
- **Created under another account:** ownership does not follow role or email. Sign in as the
  owner, or ask them to share it so you can duplicate it.

## Numbers changed after the upgrade

Dashboard MTTA and MTTR are now medians and p90, not averages, so they usually read lower. Older
widgets were mapped to the closest catalog metric. The one-time note on each migrated dashboard
says so. See the [metric catalog](./metric-catalog#what-changed-medians-instead-of-averages).

## Widgets are empty or unexpected

Clear the filters, widen the period and confirm matching incidents exist. **No data** means
nothing qualifies, which is not the same as zero. Remember that each viewer sees only what they
can read, so a colleague's dashboard can show different numbers to you.

A widget that says **You do not have access to this metric.** needs runbook, status page or
administrator access. A widget that says **This metric no longer exists.** should be replaced by
the owner. **Couldn't load** is temporary; select **Retry**.

## A metric is missing from Add widget

The drawer lists only metrics you may see. Clear the search and select **All**. Administrator,
runbook and status page metrics need that access.

## Changes did not persist

- Confirm you selected **Save** and saw **Dashboard saved**, then reload.
- A ready-made dashboard is a preview until you select **Use this dashboard**.
- Only the owner can save. Otherwise you see "Only the owner can change this dashboard. Duplicate
  it to make your own copy."
- If someone else saved while you edited, OpsKnight asks whether to overwrite their changes.
- If the tab closed before saving, reopen **Edit** and select **Restore them** to recover the
  local draft.

## Scheduled delivery did not arrive

- Check the schedule on **Reports › Scheduled**: it may be **Paused**.
- Each recipient must be able to open the dashboard; otherwise they are skipped. Share it with
  them first.
- A schedule stops sending if its owner loses report access.
- For Slack or Teams, confirm the incoming-webhook URL still works.

## A public link does not work

Every invalid, expired or revoked link shows "Dashboard unavailable", deliberately the same. Check
that **Public dashboard links** is still on (**Reports › Scheduled**, administrators), that the
link has not expired, and that its creator still has access. Create a new link if needed.

## Deletion fails

Only the owner can delete a dashboard, and it needs `report.manage`. Deletion is permanent and
also removes the dashboard's schedules.
