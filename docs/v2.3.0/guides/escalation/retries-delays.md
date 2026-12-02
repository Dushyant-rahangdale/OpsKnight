---
title: Configure escalation retries and delays
order: 5
description: Set and validate escalation timing without creating alert storms, dead time, or impossible response objectives.
type: how-to
product_area: escalation
audience: [administrator]
reader:
  status: READER_COMPLETE
  task: Configure and validate escalation step retries and delays.
verification:
  level: source
  verified_at: 2026-09-29
  evidence:
    [
      src/lib/escalation/planner.ts,
      src/lib/escalation/policy-validation.ts,
      src/lib/escalation/worker.ts,
      src/lib/escalation/exhausted-alert.ts,
    ]
---

# Configure escalation retries and delays

## Before you begin

Know incident response objective, provider delivery characteristics, responder expectations, and total acceptable time before each fallback.

## Open the feature

Open **Escalation policies → select policy → Steps**, then edit the intended step timing.

## Configure timing

1. Set the wait/delay before advancement according to product fields.
2. Configure bounded retry behavior only where it improves delivery without duplicate storm risk.
3. Calculate cumulative elapsed time through all preceding steps/retries.
4. Save and review the full timeline.

## What OpsKnight does

The escalation planner schedules eligible work for the current incident/policy generation. Acknowledgement or terminal state changes suppress/complete later work according to lifecycle rules. Provider retry and policy advancement are distinct concerns.

## Repeat the policy

On the policy page, **Repeat policy** (0 to 9, default 0) restarts the policy at level 1 when nobody has acknowledged after the last level. With the REST API, send `repeatCount` on `POST /api/v2/escalation-policies` or `PATCH /api/v2/escalation-policies/{id}`.

- The restart waits the longer of level 1's delay and the last level's delay, then pages level 1 again. The timeline reads "Repeating escalation policy (1 of 2)".
- Each repeat is a new escalation generation, so its pages and step history are separate from the previous pass.
- Only a pass that reached somebody repeats. A pass that reached nobody ends as failed instead of looping.
- Reopening the incident, or switching its policy, starts the repeat count again.
- The escalation preview shows how many repeats are left ("Level 2 of 3 (Payments), 1 repeat left"; `repeatsRemaining` in the API).

## When nobody acknowledges

After the last level of the last repeat pages, the run is not over yet: it waits out that level's acknowledgement window, which is the last level's own delay, or 5 minutes when that delay is shorter. It starts when the last level's first page is actually sent, so a responder whose personal notification rule holds the page back (for example email after 60 minutes) gets that time first. The timeline reads "Final escalation level reached. Waiting for acknowledgement until …".

- If the incident is still open and nobody acknowledged when the window ends, OpsKnight alerts the service team's lead, owners and admins once for that run (in the app and by email, at most 50 people) and records who was alerted on the timeline ("Escalation policy exhausted with nobody acknowledging. Alerted …"). Private incidents alert only the people who can open them.
- The service needs a team for the email. With no team (or a team with no lead, owner or admin), nobody is emailed and workspace admins are never alerted instead: the incident's assignee gets an in-app notice, and the timeline reads "Escalation ran out with nobody acknowledging. No team lead or owner to alert — assign this service to a team."
- Acknowledging, resolving, snoozing or suppressing the incident during the window cancels the alert. Reopening starts a new run that waits for its own window again.
- No alert is sent for a run that paged nobody: for example a low-urgency incident whose step conditions skip it, or whose pages were all held back by quiet hours or the responder's low-urgency notification rules.
- A medium- or high-urgency run whose responders have no contact method enabled (paged in the app only) does alert: quiet hours never hold those back, so nobody was reached at all. The Responders card lists those people as "Not reachable: no usable contact method or no access". Such a pass is not repeated, even when the policy has repeats left, so the alert is not held back by the repeat delays.
- When escalation fails to reach anyone at all (every target resolved to nobody or is unusable), there is nothing to wait for, so the alert goes out at once.

## Verify it worked

Run a controlled test with timestamps. Confirm first delivery, retry/advance time, acknowledgement stopping behavior, and no unexpected duplicate provider messages.

## Change or undo timing

Restore the prior reviewed timing values and retest. Already emitted notifications cannot be recalled; communicate accidental pages.

## Troubleshooting

**Next step is late:** inspect scheduler/queue oldest age, configured cumulative delays, provider retries, and incident acknowledgement state.

**Duplicate storm:** stop the test through correct incident lifecycle, inspect retry versus policy scheduling, and reduce unsafe repeated paths.

## Next steps

- [Attach policy to service](./attach-policy-to-service)
- [Test policy](./test-policy)
