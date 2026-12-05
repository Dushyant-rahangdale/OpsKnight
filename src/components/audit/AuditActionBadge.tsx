import { memo } from 'react';
import { cn } from '@/lib/utils';
import TruncatedText from '@/components/patterns/TruncatedText';

export type AuditActionBadgeProps = {
  action: string;
  className?: string;
};

export type ActionCategory = 'success' | 'warning' | 'danger' | 'info' | 'neutral';

export function getActionCategory(action: string): ActionCategory {
  const upper = action.toUpperCase();

  if (
    upper.includes('CREATE') ||
    upper.includes('INVITE') ||
    upper.includes('ENABLE') ||
    upper.includes('SUCCESS') ||
    upper.includes('RESOLVE') ||
    upper.includes('ACTIVATE')
  ) {
    return 'success';
  }

  if (
    upper.includes('DELETE') ||
    upper.includes('REMOVE') ||
    upper.includes('REVOKE') ||
    upper.includes('FAIL') ||
    upper.includes('SUSPEND') ||
    upper.includes('DISABLE')
  ) {
    return 'danger';
  }

  if (
    upper.includes('UPDATE') ||
    upper.includes('EDIT') ||
    upper.includes('ASSIGN') ||
    upper.includes('TRANSFER') ||
    upper.includes('CHANGE')
  ) {
    return 'info';
  }

  if (
    upper.includes('WARNING') ||
    upper.includes('TRIGGER') ||
    upper.includes('BREACH') ||
    upper.includes('ALERT')
  ) {
    return 'warning';
  }

  return 'neutral';
}

function getCategoryTextClass(category: ActionCategory): string {
  switch (category) {
    case 'success':
      return 'text-emerald-700 dark:text-emerald-200/95';
    case 'info':
      return 'text-blue-700 dark:text-blue-200/95';
    case 'warning':
      return 'text-amber-700 dark:text-amber-200/95';
    case 'danger':
      return 'text-rose-700 dark:text-rose-200/95';
    case 'neutral':
    default:
      return 'text-foreground';
  }
}

function getCategoryStyle(category: ActionCategory): string {
  switch (category) {
    case 'success':
      return 'bg-emerald-50 border-emerald-200/80 dark:bg-emerald-500/10 dark:border-emerald-500/22';
    case 'info':
      return 'bg-blue-50 border-blue-200/80 dark:bg-blue-500/10 dark:border-blue-500/22';
    case 'warning':
      return 'bg-amber-50 border-amber-200/80 dark:bg-amber-500/10 dark:border-amber-500/22';
    case 'danger':
      return 'bg-rose-50 border-rose-200/80 dark:bg-rose-500/10 dark:border-rose-500/22';
    case 'neutral':
    default:
      return 'bg-muted border-border';
  }
}

function AuditActionBadge({ action, className }: AuditActionBadgeProps) {
  const category = getActionCategory(action);
  const styleClass = getCategoryStyle(category);
  const textClass = getCategoryTextClass(category);

  return (
    <span
      className={cn(
        'inline-flex max-w-full items-center overflow-hidden rounded-md border px-2 py-0.5 font-mono text-xs font-semibold tracking-tight',
        styleClass,
        textClass,
        className
      )}
    >
      <TruncatedText text={action} className={textClass} />
    </span>
  );
}

export default memo(AuditActionBadge);
