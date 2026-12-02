---
title: Read and filter a dashboard
description: Apply dashboard filters, drill into the incidents behind a number, and interpret widgets, empty states and refresh times.
type: how-to
product_area: analytics
audience: [responder, administrator, operator]
reader:
  status: READER_COMPLETE
  task: Filter and interpret an operational dashboard.
verification:
  level: source
  verified_at: 2026-11-30
  evidence: ["src/app/(app)/reports/dashboards/[id]/page.tsx", "src/app/(app)/reports/dashboards/load.ts", "src/components/reports/DashboardWorkspace.tsx", "src/components/reports/WidgetCard.tsx", "src/components/analytics/AnalyticsFilters.tsx", "src/lib/reports/catalog.ts", "src/lib/reports/resolve.ts"]
---

# Read and filter a dashboard

## Before you begin

Decide the question, the period and the team or service scope. You see numbers only for the
incidents, services and teams you can read, so a colleague may see different values on the same
dashboard.

## Open the feature

Open **Reports › Dashboards** and select a dashboard under **Your dashboards** or **Shared with
you**, or open a ready-made dashboard to preview it with your data. A badge next to the name
shows **Private**, **Team** or **Workspace**, and **By <owner>** on a dashboard someone else owns.

## Configure the filters

The filter bar is the same as on the Reports **Overview**: the period (**24 hours** to **3
years**, or **Custom**), **Teams**, **Services**, **Urgency**, **Status**, **Priority**,
**Assignee** and **Compare to previous period**. See
[Use the Reports overview](../analytics/use-analytics) for how ranges, comparison and timezones
work.

Filters apply to every widget except those whose owner fixed a widget-level period. They are kept
in the address, so you can bookmark or share a filtered view.

A dashboard has **saved filters**. Opening it without filters in the address applies the saved
ones. Changing filters while viewing does not change the saved dashboard; only the owner saves new
filters, in edit mode.

## How each widget works

- **Number** and **Gauge** widgets show one value for the scope. A coloured state means the owner
  set a target or thresholds. With comparison on, the change against the previous period is
  shown.
- **Line**, **Area**, **Bars** and **Stacked bars** show the metric per hour, day, week or month
  inside the period.
- **Ranked bars** and **Donut** break the metric down, for example by team, priority or source.
- **Tables** list services, responders, runbooks or changes. The number of rows is set per
  widget.
- **Heatmap** shows incidents by weekday and hour in your timezone.
- **Text** widgets are headings and notes the owner added.

Select the **i** next to a widget title for the metric's definition, or see the
[metric catalog](./metric-catalog). MTTA and MTTR are medians (with p90 variants), not averages.

The footer of a widget shows when its numbers were computed (**Updated …**). Where the source uses
fixed windows, it also says so, for example "Uses the nearest of 7, 30 or 90 days to the selected
period."

## See the incidents behind a number

1. Find a widget with a list icon next to its title, such as **Incidents**, **Open now**, **Ack
   SLA met**, **Resolve SLA met**, **Escalated** or **After hours**.
2. Select the icon. A panel lists the incidents behind the number, using the dashboard's filters.
3. Select an incident to open it.

From a widget's **⋯** menu you can also:

- **Show as table** (and **Show chart** to switch back) — read a chart's exact values.
- **Refresh** — reload just this widget.
- **Open details** — go to the page the metric comes from, for example **Services**.

## Keep it current

Select **Refresh** at the top to recompute every widget. In the **⋯** menu, **Auto-refresh** can
be **Off**, **Every minute**, **Every 5 minutes** or **Every 15 minutes**. Refresh pauses while the
browser tab is hidden and while you edit. The owner's auto-refresh choice is saved with the
dashboard.

## Empty and partial results

**No data** is not zero. It can mean nothing in the period qualifies (for example no resolved
incidents for MTTR), the filters exclude everything, or you cannot read the matching records.
Widen the period, clear filters and compare with the incident list before escalating.

A widget can fail on its own without affecting the others:

- **Couldn't load** with **Retry** — a temporary error.
- **You do not have access to this metric.** — the metric needs runbook, status page or
  administrator access you do not have.
- **This metric no longer exists.** — ask the owner to replace the widget.

## Verify the interpretation

Record the period and filters with any value you report. Cross-check a count against the incident
list for the same scope, and check the metric's definition before comparing two widgets.

## Undo filter changes

Clear the filters, or reopen the dashboard from **Reports › Dashboards** without filters in the
address to return to its saved filters.

## Troubleshooting

If values are empty, unexpected or stale, follow [Troubleshoot reports](./troubleshooting).

## Next steps

- [Manage a saved dashboard](./manage-dashboard)
- [Dashboard metric catalog](./metric-catalog)
- [Metrics reference](../../reference/metrics)
