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
