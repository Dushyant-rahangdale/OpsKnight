'use client';

import { useActionState, useId, useRef, useState } from 'react';
import {
  clearServiceOverrideAction,
  saveServiceIntelligenceAction,
  type ServicePolicyActionState,
} from '@/app/(app)/settings/intelligence/services/actions';
import ChoiceCards, { type Choice } from '@/components/ui/ChoiceCards';
import { policySourceWord } from '@/lib/intelligence/copy';
import ConfirmButton from '@/components/ui/ConfirmButton';
import { Button } from '@/components/ui/shadcn/button';
import { Checkbox } from '@/components/ui/shadcn/checkbox';
import type { IntelligenceModeValue } from '@/lib/intelligence/contract';
import Link from 'next/link';
import { ActionMessage as Status, fieldClass, UnsavedNotice } from '@/components/settings/form-kit';

type NoiseMode = 'OFF' | 'SHADOW' | 'ON';
const initial: ServicePolicyActionState = { message: '', ok: false };

export type ServicePolicyRow = {
  serviceId: string;
  serviceName: string;
  source: 'service' | 'global' | 'default';
  mode: IntelligenceModeValue;
  similarityEnabled: boolean;
  responseEnabled: boolean;
  triageEnabled?: boolean;
  headVersion: number;
  noiseMode: NoiseMode;
  noiseSource: 'service' | 'global';
  /** 0 when the service has no noise policy of its own yet. */
  noiseRevision: number;
  autoAvailable?: boolean;
  autoReason?: string;
};

const SUGGEST_CHOICES: ReadonlyArray<Choice<IntelligenceModeValue>> = [
  { value: 'OFF', title: 'Off', body: 'No analysis runs.' },
  { value: 'SHADOW', title: 'Watch only', body: 'Learns and records. Responders see nothing.' },
  { value: 'SUGGEST', title: 'Suggest', body: 'Responders see suggestions.' },
];

const NOISE_CHOICES: ReadonlyArray<Choice<NoiseMode>> = [
  { value: 'OFF', title: 'Off', body: 'Every alert pages as it does today.' },
  {
    value: 'SHADOW',
    title: 'Watch only',
    body: 'Records what would be held back, changes nothing.',
  },
  { value: 'ON', title: 'On', body: 'Merges repeats and quiets flapping before anyone is paged.' },
];

/** One form, one Save, for what Intelligence does and what noise controls do for a service. */
export function ServicePolicyForm({
  row,
  canManage,
}: {
  row: ServicePolicyRow;
  canManage: boolean;
}) {
  const [state, action, pending] = useActionState(saveServiceIntelligenceAction, initial);
  const [noiseMode, setNoiseMode] = useState<NoiseMode>(row.noiseMode);
  const [similarityEnabled, setSimilarityEnabled] = useState(row.similarityEnabled);
  const [responseEnabled, setResponseEnabled] = useState(row.responseEnabled);
  const [triageEnabled, setTriageEnabled] = useState(row.triageEnabled ?? false);
  const [acknowledgeReadiness, setAcknowledgeReadiness] = useState(false);
  const id = useId();
  const disabled = !canManage || pending;
  const choices: ReadonlyArray<Choice<IntelligenceModeValue>> =
    row.mode === 'AUTO' || row.autoAvailable
      ? [
          ...SUGGEST_CHOICES,
          { value: 'AUTO', title: 'Automatic', body: 'Certified services only.' },
        ]
      : SUGGEST_CHOICES;
  const sources = (
    <p className="text-xs text-muted-foreground">
      Suggestions: {policySourceWord(row.source).toLowerCase()}. Noise controls:{' '}
      {policySourceWord(row.noiseSource).toLowerCase()}. Saving a changed choice gives this service
      its own setting for it.
    </p>
  );
  return (
    <form action={action} className="space-y-4 py-3">
      <input type="hidden" name="serviceId" value={row.serviceId} />
      <input type="hidden" name="expectedHeadVersion" value={row.headVersion} />
      <input type="hidden" name="expectedNoiseRevision" value={row.noiseRevision} />
      {sources}
      <ChoiceCards
        name="mode"
        legend={`Suggestions for ${row.serviceName}`}
        choices={choices}
        defaultValue={row.mode}
        disabled={disabled}
      />
      <p className="text-xs text-muted-foreground">
        {row.autoReason ?? 'Review quality certification before enabling automatic grouping.'}{' '}
        <Link
          href={`/settings/intelligence/evaluation?serviceId=${encodeURIComponent(row.serviceId)}#grouping-quality`}
          className="underline"
        >
          Review grouping quality
        </Link>
      </p>
      <div className="space-y-2">
        <div className="flex items-start gap-3 rounded-lg border border-border/80 bg-card/50 px-3 py-2.5">
          <Checkbox
            id={`${id}-sim`}
            form="__detached__"
            checked={similarityEnabled}
            onCheckedChange={checked => setSimilarityEnabled(checked === true)}
            disabled={disabled}
            className="mt-0.5 shrink-0"
          />
          {similarityEnabled && <input type="hidden" name="similarityEnabled" value="on" />}
          <label htmlFor={`${id}-sim`} className="cursor-pointer text-sm font-medium leading-snug">
            Find similar past incidents
          </label>
        </div>
        <div className="flex items-start gap-3 rounded-lg border border-border/80 bg-card/50 px-3 py-2.5">
          <Checkbox
            id={`${id}-resp`}
            form="__detached__"
            checked={responseEnabled}
            onCheckedChange={checked => setResponseEnabled(checked === true)}
            disabled={disabled}
            className="mt-0.5 shrink-0"
          />
          {responseEnabled && <input type="hidden" name="responseEnabled" value="on" />}
          <label htmlFor={`${id}-resp`} className="cursor-pointer text-sm font-medium leading-snug">
            Suggest probable causes and runbooks
          </label>
        </div>
        <div className="flex items-start gap-3 rounded-lg border border-border/80 bg-card/50 px-3 py-2.5">
          <Checkbox
            id={`${id}-triage`}
            form="__detached__"
            checked={triageEnabled}
            onCheckedChange={checked => setTriageEnabled(checked === true)}
            disabled={disabled}
            className="mt-0.5 shrink-0"
          />
          {triageEnabled && <input type="hidden" name="triageEnabled" value="on" />}
          <label
            htmlFor={`${id}-triage`}
            className="cursor-pointer text-sm font-medium leading-snug"
          >
            Suggest triage (urgency, owner, duplicates, expected time to resolve)
          </label>
        </div>
      </div>
      <ChoiceCards
        name="noiseMode"
        legend={`Noise controls for ${row.serviceName}`}
        choices={NOISE_CHOICES}
        value={noiseMode}
        onChange={setNoiseMode}
        disabled={disabled}
      />
      {noiseMode === 'ON' && row.noiseMode !== 'ON' && (
        <div className="flex items-start gap-3 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2.5">
          <Checkbox
            id={`${id}-ack`}
            form="__detached__"
            checked={acknowledgeReadiness}
            onCheckedChange={checked => setAcknowledgeReadiness(checked === true)}
            disabled={disabled}
            className="mt-0.5 shrink-0"
          />
          {acknowledgeReadiness && <input type="hidden" name="acknowledgeReadiness" value="on" />}
          <label htmlFor={`${id}-ack`} className="cursor-pointer text-sm leading-snug">
            I understand: turn it on even without enough watch-only evidence for this service.
          </label>
        </div>
      )}
      <div className="space-y-1">
        <label htmlFor={`${id}-reason`} className="text-sm font-medium">
          Why you are changing it (recorded in the audit log)
        </label>
        <input
          id={`${id}-reason`}
          name="reason"
          type="text"
          maxLength={500}
          disabled={disabled}
          className={fieldClass}
        />
      </div>
      <div className="flex items-center gap-3">
        {canManage && (
          <Button type="submit" disabled={pending}>
            {pending ? 'Saving…' : 'Save'}
          </Button>
        )}
        <UnsavedNotice state={state} />
        <Status state={state} />
      </div>
    </form>
  );
}

export function ClearOverrideButton({
  serviceId,
  serviceName,
}: {
  serviceId: string;
  serviceName: string;
}) {
  const [state, action] = useActionState(clearServiceOverrideAction, initial);
  const formRef = useRef<HTMLFormElement>(null);
  return (
    <form ref={formRef} action={action} className="inline-flex items-center gap-2">
      <input type="hidden" name="serviceId" value={serviceId} />
      <ConfirmButton
        size="sm"
        variant="ghost"
        aria-label={`Use the all-services setting for ${serviceName}`}
        title={`Use the all-services setting for ${serviceName}?`}
        description={`${serviceName} stops having its own setting and follows the one for all services. The history of its own setting is kept.`}
        confirmLabel="Use all-services setting"
        onConfirm={() => formRef.current?.requestSubmit()}
      >
        Use all-services setting
      </ConfirmButton>
      <Status state={state} />
    </form>
  );
}
