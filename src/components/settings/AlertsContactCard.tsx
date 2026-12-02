import { Download } from 'lucide-react';
import { SettingsSection } from '@/components/settings/layout/SettingsSection';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/shadcn/alert';
import { Button } from '@/components/ui/shadcn/button';
import type { AlertsContactNumber } from '@/lib/notifications/alerts-contact';
import AlertsContactPhoneLink from './AlertsContactPhoneLink';

const CHANNEL_LABELS = new Map([
  ['VOICE', 'Calls'],
  ['SMS', 'SMS'],
  ['WHATSAPP', 'WhatsApp'],
]);

/** Profile → Notifications: save OpsKnight's sender numbers so pages get through Do Not Disturb. */
export default function AlertsContactCard({
  numbers,
  downloadUrl,
  phoneUrl,
  outdated,
}: {
  numbers: AlertsContactNumber[];
  downloadUrl: string;
  /** Absolute, signed, short-lived link for opening the card on a phone. */
  phoneUrl: string;
  /** The person saved a card whose numbers have since changed. */
  outdated: boolean;
}) {
  return (
    <SettingsSection
      id="alerts-contact"
      title="Make sure pages wake you up"
      description="Save the numbers OpsKnight calls and texts from as one contact, then let that contact through Do Not Disturb."
    >
      <div className="space-y-5 py-2">
        {outdated && (
          <Alert>
            <AlertTitle>OpsKnight numbers changed</AlertTitle>
            <AlertDescription>
              The contact you saved is out of date. Download it again and replace the old one.
            </AlertDescription>
          </Alert>
        )}

        <div className="flex flex-col gap-6 md:flex-row md:items-start">
          <div className="min-w-0 flex-1 space-y-4">
            <div>
              <p className="text-sm font-medium">OpsKnight Alerts</p>
              <ul className="mt-1 space-y-0.5 text-sm text-muted-foreground">
                {numbers.map(entry => (
                  <li key={entry.number} className="tabular-nums">
                    <a
                      href={`tel:${entry.number.replace(/[^\d+]/g, '')}`}
                      aria-label={`Call OpsKnight Alerts at ${entry.number}`}
                      className="underline-offset-2 hover:text-foreground hover:underline"
                    >
                      {entry.number}
                    </a>{' '}
                    <span className="text-xs">
                      (
                      {entry.channels
                        .map(channel => CHANNEL_LABELS.get(channel) ?? channel)
                        .join(', ')}
                      )
                    </span>
                  </li>
                ))}
              </ul>
            </div>

            <Button asChild className="gap-2">
              <a href={downloadUrl} download="OpsKnight-Alerts.vcf">
                <Download className="h-4 w-4" aria-hidden="true" />
                Add OpsKnight Alerts to contacts
              </a>
            </Button>

            <div className="grid gap-4 text-sm sm:grid-cols-2">
              <div>
                <p className="font-medium">iPhone</p>
                <ol className="mt-1 list-decimal space-y-1 pl-5 text-muted-foreground">
                  <li>Open the downloaded card and tap Create New Contact.</li>
                  <li>Tap Edit, then Ringtone, and turn on Emergency Bypass.</li>
                  <li>Do the same under Text Tone.</li>
                </ol>
              </div>
              <div>
                <p className="font-medium">Android</p>
                <ol className="mt-1 list-decimal space-y-1 pl-5 text-muted-foreground">
                  <li>Open the downloaded card and save it.</li>
                  <li>Star the contact to make it a favourite.</li>
                  <li>
                    In Do Not Disturb settings, allow calls and messages from starred contacts.
                  </li>
                </ol>
              </div>
            </div>
          </div>

          <div className="w-full shrink-0 md:w-80">
            <AlertsContactPhoneLink url={phoneUrl} />
          </div>
        </div>
      </div>
    </SettingsSection>
  );
}
