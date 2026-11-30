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
   reorder and the bin to remove. Each list holds up to 10 steps.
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
