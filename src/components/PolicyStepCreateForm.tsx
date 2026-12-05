'use client';

import { useTransition, useState } from 'react';
import { useRouter } from 'next/navigation';
import { notify } from '@/lib/toast';
import { Button } from '@/components/ui/shadcn/button';
import { Input } from '@/components/ui/shadcn/input';
import { Label } from '@/components/ui/shadcn/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/shadcn/select';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '@/components/ui/shadcn/sheet';
import { Clock, Plus } from 'lucide-react';
import { Checkbox } from '@/components/ui/shadcn/checkbox';
import PolicyTargetCombobox from '@/components/policies/PolicyTargetCombobox';
import EscalationConditionsEditor, {
  type EditableEscalationCondition,
} from '@/components/policies/EscalationConditionsEditor';

type PolicyStepCreateFormProps = {
  policyId: string;
  users: Array<{
    id: string;
    name: string;
    email: string;
    avatarUrl?: string | null;
    gender?: string | null;
  }>;
  teams: Array<{ id: string; name: string }>;
  schedules: Array<{ id: string; name: string }>;
  addStep: (policyId: string, formData: FormData) => Promise<{ error?: string } | undefined>;
};

export default function PolicyStepCreateForm({
  policyId,
  users,
  teams,
  schedules,
  addStep,
}: PolicyStepCreateFormProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [showForm, setShowForm] = useState(false);
  const [targetType, setTargetType] = useState<'USER' | 'TEAM' | 'SCHEDULE'>('USER');
  const [conditions, setConditions] = useState<EditableEscalationCondition[]>([]);
  const [targetId, setTargetId] = useState('');

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const formData = new FormData(e.currentTarget);
    formData.set('conditions', JSON.stringify(conditions));
    startTransition(async () => {
      try {
        const result = await addStep(policyId, formData);
        if (result?.error) {
          notify.error(result.error);
        } else {
          notify.success('Escalation step added successfully');
          setShowForm(false);
          router.refresh();
        }
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error);
        notify.error(errorMessage || 'Failed to add step');
      }
    });
  };

  const handleOpenChange = (next: boolean) => {
    setShowForm(next);
    if (next) {
      setTargetType('USER');
      setTargetId('');
      setConditions([]);
    }
  };

  return (
    <Sheet open={showForm} onOpenChange={handleOpenChange}>
      <SheetTrigger asChild>
        <Button type="button" size="sm" className="h-9 gap-1.5">
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          Add Escalation Step
        </Button>
      </SheetTrigger>
      <SheetContent side="right" className="flex w-full flex-col gap-0 p-0 sm:max-w-lg">
        <SheetHeader className="border-b border-border px-6 py-5 pr-12 text-left">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
              <Clock className="h-5 w-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <SheetTitle className="text-lg font-semibold">Add escalation step</SheetTitle>
              <SheetDescription className="text-xs text-muted-foreground">
                Pick a target responder, delay window, and alert channels for this step.
              </SheetDescription>
            </div>
          </div>
        </SheetHeader>

        <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
          <div className="flex-1 space-y-4 overflow-y-auto px-6 py-5">
            <div className="space-y-2">
              <Label>Target Type</Label>
              <Select
                name="targetType"
                value={targetType}
                onValueChange={(val: 'USER' | 'TEAM' | 'SCHEDULE') => {
                  setTargetType(val);
                  setTargetId('');
                }}
                disabled={isPending}
              >
                <SelectTrigger className="bg-card">
                  <SelectValue placeholder="Select type" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="USER">User</SelectItem>
                  <SelectItem value="TEAM">Team</SelectItem>
                  <SelectItem value="SCHEDULE">Schedule (On-Call)</SelectItem>
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                {targetType === 'USER' && 'Notify a specific user'}
                {targetType === 'TEAM' && 'Notify all members of a team'}
                {targetType === 'SCHEDULE' && 'Notify the user currently on-call'}
              </p>
            </div>

            <div className="space-y-2">
              <Label className="text-xs font-semibold">
                {targetType === 'USER' && 'Assignee User (Searchable)'}
                {targetType === 'TEAM' && 'Target Team (Searchable)'}
                {targetType === 'SCHEDULE' && 'Target On-Call Schedule (Searchable)'}
              </Label>

              {targetType === 'USER' && (
                <PolicyTargetCombobox
                  targetType="USER"
                  name="targetUserId"
                  onSelect={setTargetId}
                  users={users}
                  disabled={isPending}
                  required
                />
              )}

              {targetType === 'TEAM' && (
                <PolicyTargetCombobox
                  targetType="TEAM"
                  name="targetTeamId"
                  onSelect={setTargetId}
                  teams={teams}
                  disabled={isPending}
                  required
                />
              )}

              {targetType === 'SCHEDULE' && (
                <div className="space-y-1.5">
                  <PolicyTargetCombobox
                    targetType="SCHEDULE"
                    name="targetScheduleId"
                    onSelect={setTargetId}
                    schedules={schedules}
                    disabled={isPending}
                    required
                  />
                  <p className="text-xs text-amber-700 dark:text-amber-300">
                    Schedule timezone is authoritative. Changing it can shift coverage.
                  </p>
                </div>
              )}
            </div>

            <div className="space-y-2">
              <Label>Delay (minutes)</Label>
              <Input
                name="delayMinutes"
                type="number"
                min="0"
                defaultValue="0"
                required
                disabled={isPending}
                className="bg-card"
              />
              <p className="text-xs text-muted-foreground">
                Wait time before this step is executed. Use 0 for immediate.
              </p>
            </div>

            <EscalationConditionsEditor
              value={conditions}
              onChange={setConditions}
              disabled={isPending}
            />

            <div className="space-y-2">
              <Label>Notification Channels</Label>
              <input type="hidden" name="notificationChannelsSubmitted" value="true" />
              <div className="grid grid-cols-2 gap-2 text-xs">
                {[
                  ['EMAIL', 'Email'],
                  ['SMS', 'SMS'],
                  ['VOICE', 'Voice Call'],
                  ['PUSH', 'Push'],
                  ['WHATSAPP', 'WhatsApp'],
                ].map(([value, label]) => (
                  <label key={value} className="flex min-h-9 items-center gap-2">
                    <Checkbox name="notificationChannels" value={value} defaultChecked />
                    {label}
                  </label>
                ))}
              </div>
              <p className="text-xs text-muted-foreground">
                Only channels also enabled by the responder will be used.
              </p>
            </div>
          </div>

          <SheetFooter className="border-t border-border bg-card px-6 py-4 flex-row gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setShowForm(false)}
              disabled={isPending}
              className="flex-1"
            >
              Cancel
            </Button>
            <Button type="submit" disabled={isPending || !targetId} className="flex-1">
              {isPending ? 'Adding...' : 'Add Step'}
            </Button>
          </SheetFooter>
        </form>
      </SheetContent>
    </Sheet>
  );
}
