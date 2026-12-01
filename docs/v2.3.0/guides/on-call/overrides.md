---
title: Add an on-call override
order: 6
description: Temporarily replace scheduled coverage without rewriting the rotation.
type: how-to
product_area: on-call
audience: [administrator, responder]
reader:
  status: READER_COMPLETE
  task: Add, verify, and remove a temporary on-call override.
  evidence: [docs/v2.3.0/assets/on-call-schedule-detail.png]
verification:
  level: source
  verified_at: 2026-09-27
  evidence:
    - src/lib/schedules/capabilities.ts
    - src/lib/schedules/cover-requests.ts
    - prisma/schema.prisma
---

# Add an on-call override

![Schedule detail used to verify effective coverage and overrides](/docs/v2.3.0/assets/on-call-schedule-detail.png)

## Before you begin

Identify the covered responder, replacement responder, and exact time window.

## Open the feature

Open **Schedules → select schedule → Overrides**.

### Who can add or end an override

The console and API v2 use one rule. An administrator can add or end an override on any schedule. Anyone else needs the `operations.manage` capability (Responder) and must be on the schedule (placed in one of its layers) or lead a team that owns a service paged by it. An Auditor placed in a layer is read-only. API v2 refuses anyone else with `403 SCHEDULE_OVERRIDE_ACCESS_DENIED`: `Only an administrator, or an operator who is on this schedule or leads its owning team, can manage overrides.`

## Configure the override

1. Select the replacement responder and explicit start/end times.
2. Verify effective on-call ownership inside and outside the override window.

Open the schedule, create an override with replacement responder, start, and end
times, and verify the resulting coverage preview. Use an override for a bounded
exception; edit the layer only when the recurring rotation itself is wrong.

Avoid overlapping overrides for the same responder and interval. Record times in
the schedule's displayed time zone and verify their stored UTC boundaries.

## What OpsKnight does

The bounded override replaces effective ownership during its window without rewriting recurring layer order. After the window, schedule computation returns to the underlying layers.

### Cover suggestions

When the intelligence master switch and **Suggest people** are on (both off by
default), the override form suggests up to five people to cover the window. It
does so only when the window leaves time uncovered or the override replaces
someone, and only for windows up to 14 days. Candidates come from the
schedule's layer members and the teams whose services this schedule pages,
minus whoever is already on call and the person being replaced. They are ranked
by whether the window falls in their daytime, then by fewest pages and night
pages over the last 28 days. Page counts are shown only for people whose load
you may see (yourself, as team lead, or as an admin). Only users who can create
overrides on the schedule get suggestions; picking one is still your decision.

### Load and fairness

When **Compute operations insights** and its **On-call schedules** area are on
(both off by default), the schedule page shows a **Load & fairness** panel:
pages and on-call time per person over a recent window, with nights counted as
22:00–07:00 in each person's time zone.

## Ask a teammate to cover (cover requests)

Instead of creating the override yourself, you can ask for cover and let the
person who takes it accept. Open **Schedules → select schedule → Overrides →
Cover requests → Request cover**, then choose:

- **A specific teammate**: only they can accept or decline.
- **Anyone on this schedule**: every other responder in the schedule's layers
  is notified, and the first to accept covers you.

Pick a start and end in the schedule's time zone (the start must be in the
future, and a request spans at most 31 days) and add an optional note of up to
500 characters. You can have only one open request per overlapping period on a
schedule.

To request cover you must be in one of the schedule's layers and have the
`operations.manage` capability (Responder or Administrator). The teammate gets
an in-app notification that opens the schedule's **Cover requests** list,
where **Accept** and **Decline** appear.

| Request                 | Who can accept                                                        | Who can decline                    | Who can cancel                     |
| ----------------------- | --------------------------------------------------------------------- | ---------------------------------- | ---------------------------------- |
| A specific teammate     | That teammate, if they have `operations.manage`                       | That teammate                      | The requester, or an administrator |
| Anyone on this schedule | Any other responder in the schedule's layers with `operations.manage` | Nobody (leave it for someone else) | The requester, or an administrator |

When someone accepts, OpsKnight creates a replacement override (the acceptor
replaces the requester for the requested window) through the same command as
**Add override**, so the same checks apply: both people must be active, the
acceptor cannot be a stakeholder, the requester must still be in a layer, and
the requester must not already be replaced by another override in that window.
The request is claimed in the same transaction as the override, so when two
people accept an open request at the same time only one override is created and
the other person sees "Someone has already accepted this cover request." The
requester and the leads of teams whose services page the schedule are notified.

A request that nobody accepts **expires when its period starts**, and the
requester is told they are still on call. Declines and cancellations notify the
other party too. Every step (`schedule.cover.requested`, `.accepted`,
`.declined`, `.cancelled`, `.expired`) is written to the audit log and shown in
the schedule's activity feed.

Cover requests are available on the schedule page of the web console. They are
not yet available in the mobile layout, API v2, MCP, Slack or Microsoft Teams;
use overrides there.

## Verify it worked

Inspect a timestamp before, inside, and after the window. Confirm the expected responder and run a controlled route test when the override affects production paging.

## Remove or change the override

Remove an override that has not started through the schedule controls, then recheck inside/outside timestamps. An override already in progress is ended now rather than erased, so the coverage it served stays in the schedule history; a finished override cannot be deleted. For a recurring change, update the layer instead.

## Troubleshooting

**Wrong window:** verify schedule display time zone, entered local time, stored UTC boundary, and DST.

**Override loses to another exception:** inspect overlapping overrides and remove ambiguity rather than relying on implicit precedence.

## Next steps

- [Verify handoffs](./handoffs)
- [Test on-call](./test-on-call)
