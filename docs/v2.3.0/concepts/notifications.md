---
title: Notifications
description: Notification intent, routing, delivery, and provider feedback.
type: concept
product_area: notifications
audience: [administrator, responder, operator]
verification:
  level: source
  verified_at: 2026-11-30
  evidence:
    [
      src/lib/notification-control-plane.ts,
      src/lib/notification-delivery.ts,
      src/lib/incidents/assignment.ts,
      src/lib/user-notifications.ts,
    ]
---

# Notifications

Notification intent is distinct from provider delivery. Routing selects an
eligible endpoint; delivery records provider attempts, outcomes, retry state,
and feedback without rewriting the incident lifecycle.

The control plane stores one logical intent and provider-specific attempts.
Stable identity makes retries safe, while provider admission protects shared
capacity. Retryable, permanent, deferred, and successful outcomes have different
operator actions; a queued intent is not proof that a human received it.

Endpoint verification, user preferences, service routing, provider configuration,
and incident urgency all participate in eligibility. Provider callbacks update
delivery evidence but cannot move the incident lifecycle. See the
[delivery reference](../reference/notifications/) and [inspection guide](../guides/notifications/inspect-delivery).

## Personal notification rules

A page goes to every channel a responder has enabled, at once, unless they set
personal notification rules. Rules are ordered steps per urgency (high, which
also covers medium, and low): a channel and a delay of 0 to 60 minutes. Delayed
steps are durable notifications scheduled for later, so a restart neither loses
nor repeats them. They are dropped when the incident leaves the open state, the
escalation is re-run or the incident is reassigned away, and a step that can
never arrive sends the next one at once. See
[Set your notification rules](../guides/notifications/user-preferences.md#set-your-notification-rules).

## Event subscriptions and remote acknowledgement

Paging is only one kind of notification. Event subscriptions add non-paging
notices: following a service's incidents, or choosing the channels for updates
on incidents a responder is involved in. They are in-app plus optional email,
push or Slack DM, respect quiet hours, re-check incident visibility at send time
and are capped per event. A page can be answered from where it arrived (push
button, SMS reply, call key press, email link); each path runs the same
lifecycle command as the incident page with a status fence, per-incident
authorization, a single audit entry and replay protection. See
[Subscribe to incident events](../guides/notifications/user-preferences.md#subscribe-to-incident-events)
and [Acknowledge from anywhere](../guides/notifications/user-preferences.md#acknowledge-from-anywhere).

## Bundled and rolled-up pages

Each user can turn on **Bundle low-urgency pages** (off by default) from the
noise card on the Insights page or the mobile Intelligence screen. With it on,
a page is bundled only when the incident is low urgency and not `P1` or `P2`.
The first such page on a channel arrives at once; further ones on that channel
within five minutes are held and arrive together as one notification marked
"Bundled low-urgency pages". Bundled pages are sent at normal responder
priority instead of responder-critical. High-urgency pages are never bundled.

When noise control groups an incident under a storm parent before paging, that
child has no escalation of its own. Its service notifications (Slack, Teams,
webhooks and other service channels) roll up under the parent incident instead
of posting separately.

Each page sent by an escalation step stores that step's index, which feeds the
per-step outcome analytics on escalation policies.

## Assignment notifications

When an incident is assigned to a person, that person receives **Incident
Assigned to You** on their enabled channels (quiet hours apply to low-urgency
incidents as for any page). A team assignment notifies the team's members who
have team notifications turned on. The person who made the assignment is never
notified of it, including when they assign the incident to themselves.

The previous assignee receives an in-app **Incident Unassigned** notice that
names the new owner. It is never sent by email, SMS, voice, push or WhatsApp,
and it is skipped when the previous assignee made the change. Assigning the
owner an incident already has sends nothing.

Shift-handoff digests and shift reminders go by email only to people who have
email notifications turned on; the in-app digest is always written.
