'use client';

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/shadcn/select';
import TruncatedText from '@/components/patterns/TruncatedText';
import { INCIDENT_ROLES, type IncidentRoleKey } from '@/lib/incidents/roles';
import { cn } from '@/lib/utils';

const NONE = '__none__';

export type TemplateDefaultRolesValue = Partial<Record<IncidentRoleKey, string>>;

/** Optional role holders applied to every incident declared from the template. */
export default function TemplateDefaultRoles({
  users,
  value,
  onChange,
  embedded = false,
}: {
  users: Array<{ id: string; name: string }>;
  value: TemplateDefaultRolesValue;
  onChange: (next: TemplateDefaultRolesValue) => void;
  /** Omit outer card border when rendered inside a divided form container. */
  embedded?: boolean;
}) {
  const holderOf = (key: IncidentRoleKey) =>
    Object.entries(value).find(([roleKey]) => roleKey === key)?.[1];

  return (
    <div
      className={cn(
        'space-y-4',
        embedded
          ? 'px-5 py-5 sm:px-6'
          : 'rounded-lg border border-border bg-card p-5 text-card-foreground shadow-xs sm:p-6'
      )}
    >
      <div>
        <h3 className="text-sm font-semibold text-foreground">Default Roles</h3>
        <p className="mt-0.5 text-xs text-muted-foreground">
          Optional responders automatically assigned when an incident opens from this template.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {INCIDENT_ROLES.map(role => (
          <div key={role.key} className="space-y-1.5">
            <label
              htmlFor={`default-role-${role.key}`}
              className="block text-xs font-medium text-foreground"
            >
              {role.label}
            </label>
            <Select
              value={holderOf(role.key) ?? NONE}
              onValueChange={next => {
                const rest = Object.fromEntries(
                  Object.entries(value).filter(([roleKey]) => roleKey !== role.key)
                ) as TemplateDefaultRolesValue;
                onChange(next === NONE ? rest : { ...rest, [role.key]: next });
              }}
            >
              <SelectTrigger id={`default-role-${role.key}`} className="h-9 text-xs">
                <SelectValue placeholder="Unassigned" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE} className="text-xs text-muted-foreground">
                  Unassigned
                </SelectItem>
                {users.map(user => (
                  <SelectItem key={user.id} value={user.id} className="text-xs">
                    <TruncatedText text={user.name} />
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">{role.description}</p>
          </div>
        ))}
      </div>
    </div>
  );
}
