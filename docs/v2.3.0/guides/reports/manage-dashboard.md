---
title: Manage a saved dashboard
description: Edit a dashboard's layout and widgets, save safely, and duplicate, download, print, set as default or delete it.
type: how-to
product_area: analytics
audience: [responder, administrator, operator]
reader:
  status: READER_COMPLETE
  task: Maintain a saved dashboard and its widgets.
verification:
  level: source
  verified_at: 2026-11-30
  evidence: ["src/components/reports/DashboardWorkspace.tsx", "src/components/reports/DashboardCanvas.tsx", "src/components/reports/WidgetDrawer.tsx", "src/components/reports/WidgetCard.tsx", "src/lib/reports/dashboards.ts", "src/lib/reports/dashboard-model.ts", "src/components/reports/export-csv.ts", "src/components/reports/PrintView.tsx"]
---

# Manage a saved dashboard

## Before you begin

Open a dashboard you own; you also need `report.manage`. A dashboard shared with you can be
viewed, refreshed, presented and downloaded, but not changed. Use **Duplicate** to make your own
copy.

## Open edit mode

Open **Reports › Dashboards**, select the dashboard, then select **Edit**. Edit mode shows the
**Dashboard name** field, **Add widget**, **Undo**, **Cancel** and **Save**, plus a status that
reads **No changes** or **Unsaved changes · filters are saved with the dashboard**.

## Add a widget

1. Select **Add widget**.
2. Search (for example `MTTR`, `noise`, `error budget`) or pick a family such as **Incidents &
   SLA** or **Noise & AIOps**. Only metrics you are allowed to see are listed. See the
   [metric catalog](./metric-catalog) for every metric.
3. Select a metric. The drawer shows a live preview with your data.
4. Adjust the settings (below) and select **Add to dashboard**.

A metric can be added more than once, for example with different periods. A dashboard holds up
to 40 widgets.

API clients can refuse to overwrite a newer save by sending the dashboard's `updatedAt` as an `If-Match` header on `PUT /api/dashboards/{id}`; a stale value answers 409.

## Configure a widget

In edit mode, open a widget's **⋯** menu and select **Edit widget**. Depending on the metric you
can set:

- **Title** — replaces the metric name. Leave it blank to use the metric name.
- **Show as** — the visualisation: **Number** or **Gauge** for single values; **Line**, **Area**,
  **Bars**, **Stacked bars** or **Table** for trends; **Ranked bars**, **Donut** or **Table** for
  breakdowns; **Heatmap** or **Table** for the weekday-by-hour view.
- **Period** — **Same as dashboard**, or a fixed period from the last 24 hours to the last 3 years.
- **Compare with previous period** — shows the change against the period before.
- **Target and thresholds** (single values only) — **Target**, **Watch at** and **Off target
  at**. For metrics where higher is better, values below a threshold are flagged; otherwise values
  above are flagged. Enter durations in **minutes** and money in cents.
- **Rows to show** (tables and breakdowns) — 1 to 50.

Select **Apply**, then **Save** the dashboard. Applying alone does not save.

### Add a heading or note

Add the **Text** metric from the **Layout** family. Type the text; start a line with `# ` for a
heading or `## ` for a subheading. Use it to label sections of a long dashboard.

## Arrange the layout

The dashboard is a 12-column grid. In edit mode:

- **Move** a widget by dragging its grip (top left). The other widgets move out of the way.
- **Resize** a widget by dragging its bottom-right corner. It snaps to the grid.
- **Keyboard:** focus the grip, then use the arrow keys to move and **Shift** + arrow keys to
  resize.
- **Duplicate** or **Remove** a widget from its **⋯** menu.

On a phone, widgets show in one column in reading order.

**Undo** reverses the last change. **Cancel** discards all unsaved changes (after a confirmation)
and leaves edit mode.

## How saving works

Select **Save**. The name, widgets, layout, **filters** and **auto-refresh** setting are saved
together; the next person who opens the dashboard without filters in the link sees the saved
filters.

OpsKnight protects your work while you edit:

- **Local draft.** Unsaved changes are kept in this browser. If the tab closes, reopening edit
  mode offers **Restore them** or **Discard**.
- **Leave warning.** Leaving the page with unsaved changes asks you to confirm.
- **Save conflict.** If someone saved the dashboard after you started editing, OpsKnight says so.
  Select **OK** to overwrite their changes with yours, or **Cancel** to keep editing.

## Delete, duplicate, download or print

Open the **⋯** menu next to **Share**:

- **Duplicate** — saves a private copy named `<name> (copy)` that you own. On a ready-made
  dashboard this is **Copy to my dashboards**.
- **Make my default** — puts this dashboard first in your list and in TV playlists. Only your own
  dashboards can be your default; **Remove as default** undoes it.
- **Download CSV** — downloads the numbers already on screen, with the current filters.
- **Print or save as PDF** — opens a print layout in a new tab with the period, timezone and
  print time, and opens the browser print dialog. Choose **Save as PDF** as the destination.
- **Delete** — after confirmation, deletes the dashboard and its widgets. It cannot be undone,
  and any schedules on it stop.

The same **Duplicate**, **Make my default** and **Delete** actions are on each dashboard's **⋯**
menu on the **Dashboards** tab.

For sharing, scheduling and TV mode, see
[Schedule, share and present dashboards](./schedule-and-share).

## Verify saved changes

After **Dashboard saved** appears, reload the page. Confirm the name, widgets, layout and filters
remain.

## Troubleshooting

- **Edit is missing:** you are not the owner, or you lack `report.manage`. Duplicate the
  dashboard to edit a copy.
- **Save is disabled:** nothing has changed since the last save.
- **"Someone else saved this dashboard while you were editing":** reload to see their version,
  or confirm to overwrite it.
- **"Only the owner can change this dashboard":** duplicate it to make your own copy.
- **The PDF is clipped:** change orientation, paper size, margins or scale in the browser print
  dialog.

## Next steps

- [Read and filter dashboards](./read-dashboard)
- [Schedule, share and present dashboards](./schedule-and-share)
- [Troubleshoot reports](./troubleshooting)
