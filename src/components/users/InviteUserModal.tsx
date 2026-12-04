'use client';

import { Button } from '@/components/ui/shadcn/button';
import { UserPlus } from 'lucide-react';
import UserCreateForm from '@/components/UserCreateForm';
import { cn } from '@/lib/utils';
import {
  HeroCreateSheet,
  heroPrimaryActionClass,
  useCreateParamState,
} from '@/components/patterns/CreateSheet';

type FormState = {
  error?: string | null;
  success?: boolean;
  inviteUrl?: string | null;
  emailSent?: boolean;
  providerConfigured?: boolean;
  providerName?: string | null;
  recipientEmail?: string | null;
};

type InviteUserModalProps = {
  action: (prevState: FormState, formData: FormData) => Promise<FormState>;
  disabled?: boolean;
  variant?: 'default' | 'outline' | 'secondary' | 'banner' | 'topbar' | 'hero';
  size?: 'default' | 'sm' | 'lg' | 'icon';
  className?: string;
  label?: string;
  defaultOpen?: boolean;
};

export default function InviteUserModal({
  action,
  disabled = false,
  variant = 'default',
  size = 'sm',
  className,
  label = 'Invite User',
  defaultOpen = false,
}: InviteUserModalProps) {
  const [open, handleOpenChange] = useCreateParamState(defaultOpen);

  const trigger =
    variant === 'hero' ? (
      <Button
        type="button"
        size="sm"
        disabled={disabled}
        className={cn(heroPrimaryActionClass, className)}
      >
        <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
        <span>{label}</span>
      </Button>
    ) : variant === 'banner' || variant === 'topbar' ? (
      <Button
        type="button"
        size="sm"
        disabled={disabled}
        className={cn(
          'h-8 sm:h-8.5 px-3 font-semibold text-xs gap-1.5 rounded-md transition-colors shrink-0 select-none cursor-pointer',
          className
        )}
      >
        <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
        <span>{label}</span>
      </Button>
    ) : (
      <Button
        type="button"
        variant={variant}
        size={size}
        disabled={disabled}
        className={cn('h-8 sm:h-9 font-semibold text-xs gap-1.5 cursor-pointer', className)}
      >
        <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
        <span>{label}</span>
      </Button>
    );

  return (
    <HeroCreateSheet
      open={open}
      onOpenChange={handleOpenChange}
      triggerLabel={label}
      trigger={trigger}
      title="Invite New User"
      description="Send an onboarding invitation and configure initial role permissions for this team member."
      icon={<UserPlus className="h-4 w-4" aria-hidden="true" />}
    >
      <UserCreateForm
        action={action}
        disabled={disabled}
        onCancel={() => handleOpenChange(false)}
      />
    </HeroCreateSheet>
  );
}
