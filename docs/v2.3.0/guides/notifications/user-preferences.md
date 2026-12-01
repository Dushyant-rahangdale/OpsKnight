---
title: Configure responder notification preferences
order: 11
description: Enable usable personal endpoints and verify quiet-hours, opt-out, channel, and incident eligibility.
type: how-to
product_area: notifications
audience: [responder, administrator]
reader:
  status: READER_COMPLETE
  task: Configure and verify a responder's notification preferences.
verification:
  level: source
  verified_at: 2026-09-29
  evidence:
    [
      src/lib/user-notifications.ts,
      src/lib/user-notification-endpoints.ts,
      src/app/api/settings/notifications/,
      src/lib/notifications/alerts-contact.ts,
      src/lib/notifications/rules.ts,
      src/lib/escalation/notification-intents.ts,
      src/lib/notifications/subscriptions.ts,
      src/lib/notifications/remote-actions.ts,
      src/app/api/webhooks/notifications/twilio/sms/route.ts,
      src/app/api/notifications/action/route.ts,
    ]
---

# Configure responder notification preferences

## Before you begin

The administrator must configure the provider. Know which channels the escalation/service route uses and ensure the responder has a verified usable email/phone/device endpoint.

## Open the feature

Open **Settings → Profile**, then select the **Notifications** tab. The
administrator-only **Settings → Notifications** page configures providers; it
does not contain responder preferences.

## Configure preferences

1. Review each personal endpoint and its health/verification state.
2. Enable intended channels/events.
3. Configure quiet hours or opt-out behavior deliberately.
4. Save and confirm displayed state.
5. Run a controlled notification/incident test.

## Set your notification rules

Notification rules decide how a page reaches you. Each rule is one step: a
channel and how many minutes after the page it is sent. There is one list for
**high urgency** (medium-urgency incidents use it too) and one for **low
urgency**.

1. On the **Notifications** tab, find **Notification rules**.
2. Select **Use recommended** for a starting point, or **Add step** to build
   your own. The recommended high-urgency list is push at 0 minutes, SMS at 1
   and a phone call at 3, limited to channels you can receive on. The
   recommended low-urgency list is email at 0.
3. Pick a channel and a delay (0 to 60 minutes) for each step. Use the arrows to
   reorder and the bin to remove. Each list holds up to 10 steps, uses a
   channel at most twice, and puts two steps on the same channel at least 2
   minutes apart.
4. Select **Save rules**.

Only channels that are enabled, configured by an administrator and working for
you can be chosen. Turn a channel on, add your phone number and use its test
button under **Notification preferences** first. A red banner warns you when no
high-urgency step can ring your phone (a call or SMS).

How the steps run:

- Steps at 0 minutes are sent when you are paged. Later steps are queued and
  sent at their time.
- Every pending step stops as soon as the incident is acknowledged, resolved,
  snoozed or suppressed, when the escalation is re-run, or when the incident is
  reassigned to someone else.
- If a step can never arrive (a permanent provider failure, a bounced email, an
  invalid number or an opt-out), your next step is sent straight away instead of
  waiting for its time.
- A step whose channel stopped working is skipped. If none of your steps can be
  used, OpsKnight falls back to paging every enabled channel at once, so you are
  never left with only an in-app notice.
- If an escalation step is limited to some channels, only your steps on those
  channels run. When none of your steps match, all of them run.
- Quiet hours still hold back low-urgency steps that would ring inside your
  quiet window. High-urgency steps always ring.

With no steps in a list, nothing changes: every enabled channel is paged at once,
as in earlier releases. Removing all steps returns to that behaviour.

API clients and the MCP server can read and replace your own rules with
`GET` and `PUT /api/v2/users/me/notification-rules` (MCP tools
`my_notification_rules` and `my_notification_rules_update`). Updates need the
`notification-preferences:write` scope, an `If-Match` revision and an
`Idempotency-Key`. Each change is recorded in the audit log as
`user.notification_rules.updated`.

## Subscribe to incident events

Subscriptions keep you informed without paging you. They never call or text
you and never take part in escalation. You always get an in-app notification;
you can add **Email**, **Push** or **Slack DM** copies. Quiet hours hold back the
push copy whatever the incident urgency (email and Slack DMs are not held,
the same rule as for low-urgency pages).

On the **Notifications** tab, find **Incident subscriptions**:

- **Incidents I am involved in** covers incidents assigned to you, that paged
  you or that you watch. Tick **Choose channels myself**, pick the events
  (**Acknowledged**, **Resolved**, **Reopened**) and the extra channels. An event
  you leave unticked arrives in the app only. With the box unticked, nothing
  changes: these updates use every enabled channel, as in earlier releases.
- **Services I follow** tells you about incidents on a service you are not
  paged for. Select **Follow a service**, then pick the events (**Triggered**,
  **Acknowledged**, **Resolved**, **Reopened**) and, optionally, urgencies (none
  ticked means every urgency). You can follow up to 20 services, and only
  services you can see.

Select **Save subscriptions**. Each change is audited as
`user.incident_subscriptions.updated`.

What to expect:

- People already paged for a new incident do not get a second "triggered"
  notice, and people who already got a lifecycle update are not notified twice.
- A subscriber who can no longer see the incident is skipped.
- At most 100 subscribers are notified per incident event; a busier service
  logs `subscriptions.fanout_capped`.

API clients and MCP use `GET` and `PUT /api/v2/users/me/incident-subscriptions`
(MCP tools `my_incident_subscriptions` and `my_incident_subscriptions_update`).
Updates need the `notification-preferences:write` scope, `If-Match` and an
`Idempotency-Key`.

## Acknowledge from anywhere

You can acknowledge, and in most cases resolve, a page without opening
OpsKnight. Every route runs the same acknowledgement or resolution as the
incident page, checks that you may still act on that incident, refuses a stale
action when the incident has already moved, records the action once in the
timeline and audit log, and ignores a repeated reply or click.

| Where             | How                                                                                                 | Can resolve |
| ----------------- | --------------------------------------------------------------------------------------------------- | ----------- |
| Push notification | **Acknowledge** button on the notification                                                          | No          |
| SMS (Twilio)      | Reply `4` to acknowledge or `6` to resolve, followed by the 6-digit code from the page (`4 042117`) | Yes         |
| Phone call        | Press `1` during the call                                                                           | No          |
| Email             | **Acknowledge** or **Resolve** link under the main button                                           | Yes         |

- **SMS:** a page through Twilio looks like this:

  ```text
  OpsKnight CRITICAL: Checkout API 5xx above 20%
  Payments
  Reply 4 042117 to ack, 6 042117 to resolve
  https://ops.example.com/incidents/cmabc123def456ghi789jkl0
  ```

  The first word after OpsKnight is `CRITICAL` (high urgency), `ELEVATED`
  (medium) or `INCIDENT` (low). Acknowledged, resolved and updated messages use
  the same layout with `ACKNOWLEDGED`, `RESOLVED` or `UPDATED` and no reply line.
  Pages sent through Amazon SNS never have a reply line. Every message uses only
  the basic GSM character set (emoji and curly quotes are replaced or removed)
  so it fits one 160-character SMS: the service name is cut to 24 characters
  (then 12, then left out) and the title is shortened with `...` to fit. Only
  when the link leaves no room even then does a page use two parts (306
  characters). The full link is always kept.

  Always include the code (`4 042117`); a bare `4` or `6` only gets a reply
  explaining the format. The code must match a page sent to that number in the
  last 24 hours, and the reply must come from the number the page was sent to.
  OpsKnight does nothing when a code matches pages to more than one person, and
  after 5 wrong codes in an hour it stops accepting codes from that number for
  the rest of the hour. The administrator must point the Twilio number's
  **A message comes in** webhook to
  `https://<your-host>/api/webhooks/notifications/twilio/sms` (HTTP POST);
  OpsKnight rejects requests without a valid Twilio signature.

- **Email:** the link opens a confirmation page and only the button on that page
  changes the incident, so mail scanners that open links do nothing. Each link
  works once and expires after one hour.
- Resolving from SMS or email is refused when the service requires custom
  fields on resolution; the reply tells you to resolve it in OpsKnight.

## See what was sent to you

**Settings → Notifications → History** lists every notification sent to you:
channel, delivered or failed, the error and the incident. Add
`?incidentId=<id>` to the address to see one incident. API clients and MCP read
the same log, newest first and paged, with
`GET /api/v2/users/me/notifications` (MCP tool `my_notifications`); it includes
the latest provider attempt and error code but not message bodies or addresses.

## Make sure pages wake you up

A phone in Do Not Disturb or Focus mode silences calls and texts from unknown
numbers, including OpsKnight pages. Save OpsKnight's numbers as one contact and
let that contact through.

On the **Notifications** tab, the **Make sure pages wake you up** card lists
every number OpsKnight calls or texts from: the Twilio voice and SMS sender
number and the WhatsApp sender number, as configured by your administrator.
The card is hidden when no voice, SMS or WhatsApp sender number is configured
(for example when SMS goes only through Amazon SNS, which sends from pooled
numbers).

1. On your phone, select **Add OpsKnight Alerts to contacts**. On a computer,
   copy the link under **On a computer? Open this link on your phone** and open
   it on the phone; it is a signed link that works for 10 minutes without
   signing in there. Select **Get a new link** for a fresh one.
2. Open the downloaded `OpsKnight-Alerts.vcf` and save the contact.
3. Let it through Do Not Disturb:
   - **iPhone:** open the contact, tap **Edit → Ringtone** and turn on
     **Emergency Bypass**, then do the same under **Text Tone**.
   - **Android:** star the contact, then in **Do Not Disturb** allow calls and
     messages from starred contacts.

The download requires your session or the signed phone link. The
card contains only provider numbers, never your own data.

When an administrator later changes the sender numbers, everyone who saved an
older card gets one in-app notification, **OpsKnight numbers changed**, and the
card shows an "out of date" notice. Download the card again and replace the old
contact.

## What OpsKnight does

Eligibility combines service/policy intent, user preferences, endpoint health, quiet hours/opt-out, incident context, provider availability, and control-plane admission. An enabled channel without a usable endpoint cannot deliver.

An endpoint that is `INVALID`, `BOUNCED` or `OPTED_OUT` stays that way when a late or out-of-order provider callback arrives, for example a delivered receipt for an older message after the recipient complained. The callback does not mark it healthy or degraded, so paging does not resume on its own. Changing the address, or an explicit action by the user or an administrator, clears the state.

When one of your own contacts is `INVALID` or `BOUNCED`, **Settings → Profile → Notifications** shows "Some contacts are being skipped" with the channel and a **Reset** button. Reset returns the contact to unverified so the next notification is tried again, and records `notification.endpoint.reset` in the audit log. It does not lift `OPTED_OUT`, and a contact that bounces again is blocked again. A late provider report about a message sent before the reset is ignored, so it cannot undo the reset.

Rotating `NEXTAUTH_SECRET` does not clear these states. Address hashes are keyed by that secret, so every hash changes after a rotation. OpsKnight records a fingerprint of the key in system configuration; when it detects that the key changed, an `INVALID`, `BOUNCED` or `OPTED_OUT` endpoint stays blocked and only has its hash re-stamped. A changed address under an unchanged key still returns the endpoint to `UNVERIFIED` and needs verification again.

## Verify it worked

Test inside and, where safe, across a quiet-hours boundary. Confirm the expected channel/endpoint is selected and delivery history records the recipient/provider outcome.

## Change or undo it

Re-enable the prior channel/window or remove an obsolete endpoint after an alternate is verified. Administrators should remove endpoints for deactivated users and update on-call/escalation ownership.

## Troubleshooting

**Preference enabled but skipped:** inspect endpoint health, quiet hours, opt-out, event/channel route, incident state, and provider status.

**Wrong endpoint used:** inspect endpoint priority/current stored values and target resolution.

## Next steps

- [Manage your profile and preferences](../profile/manage-profile-and-preferences)
- [Configure routing](./configure-routing)
- [Test notification](./test-notification)
