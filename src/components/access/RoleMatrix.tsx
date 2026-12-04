import { Check, Minus } from 'lucide-react';

import {
  getRoleCapabilities,
  roleLabel,
  ROLE_DESCRIPTIONS,
  type AppRole,
  type Capability,
} from '@/lib/authorization';
import {
  ALL_CATALOGUED_CAPABILITIES,
  CAPABILITY_GROUPS,
  capabilityGroupLabel,
  capabilityInfo,
} from '@/lib/access/catalog';
import { cn } from '@/lib/utils';

const ROLES: AppRole[] = ['STAKEHOLDER', 'USER', 'AUDITOR', 'RESPONDER', 'ADMIN'];

/** Capabilities shown in the matrix, grouped. Purely personal ones are hidden as noise. */
const HIDDEN: ReadonlySet<Capability> = new Set(['user.notification_preferences'] as Capability[]);

/**
 * Role comparison generated from the enforced role definitions, so it is always accurate.
 * `highlight` marks a role (for example the one being assigned); `current` marks the viewer's.
 */
export default function RoleMatrix({
  highlight,
  current,
  compact = false,
}: {
  highlight?: AppRole | null;
  current?: AppRole | null;
  compact?: boolean;
}) {
  const roleCaps = new Map(ROLES.map(role => [role, new Set(getRoleCapabilities(role))]));
  const groups = CAPABILITY_GROUPS.map(group => ({
    group,
    label: capabilityGroupLabel(group),
    capabilities: ALL_CATALOGUED_CAPABILITIES.filter(
      capability =>
        capabilityInfo(capability).group === group &&
        !HIDDEN.has(capability) &&
        ROLES.some(role => roleCaps.get(role)!.has(capability))
    ),
  })).filter(group => group.capabilities.length > 0);

  return (
    <div className="space-y-4">
      <div className="space-y-4 sm:hidden">
        {groups.map(group => (
          <div
            key={group.group}
            className="overflow-hidden rounded-lg border border-border bg-card"
          >
            <div className="border-b border-border bg-muted/40 px-3.5 py-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              {group.label}
            </div>
            <ul className="divide-y divide-border">
              {group.capabilities.map(capability => (
                <li key={capability} className="space-y-2 px-3.5 py-3">
                  <div className="text-sm font-medium text-foreground">
                    {capabilityInfo(capability).label}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {ROLES.map(role => {
                      const has = roleCaps.get(role)!.has(capability);
                      if (!has) return null;
                      const emphasized = highlight === role || current === role;
                      return (
                        <span
                          key={role}
                          className={cn(
                            'inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-medium',
                            emphasized
                              ? 'border-primary/40 bg-primary/10 text-primary'
                              : 'border-border bg-muted/40 text-foreground'
                          )}
                        >
                          <Check
                            className="h-3 w-3 text-emerald-600 dark:text-emerald-400"
                            aria-hidden="true"
                          />
                          {roleLabel(role)}
                          {current === role && ' (You)'}
                        </span>
                      );
                    })}
                  </div>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>

      <div className="hidden overflow-x-auto rounded-lg border border-border sm:block">
        <table className="w-full min-w-[560px] border-collapse text-sm">
          <caption className="sr-only">What each role can do</caption>
          <thead>
            <tr className="bg-muted/50">
              <th
                scope="col"
                className="px-4 py-3 text-left text-[11px] font-semibold uppercase tracking-wider text-muted-foreground"
              >
                Permission
              </th>
              {ROLES.map(role => (
                <th
                  key={role}
                  scope="col"
                  className={cn(
                    'px-4 py-3 text-center font-semibold text-foreground',
                    (highlight === role || current === role) && 'bg-primary/10'
                  )}
                >
                  {/* Inner spans set case and size: a global `table th` rule uppercases headers. */}
                  <span className="block text-sm font-semibold normal-case tracking-normal">
                    {roleLabel(role)}
                  </span>
                  {current === role && (
                    <span className="mt-1 inline-block rounded-full bg-primary px-2 py-px text-[10px] font-semibold uppercase tracking-wider text-primary-foreground">
                      You
                    </span>
                  )}
                </th>
              ))}
            </tr>
            {!compact && (
              <tr className="border-b border-border">
                <td />
                {ROLES.map(role => (
                  <td
                    key={role}
                    className={cn(
                      'px-4 pb-3 text-center align-top text-[11px] leading-relaxed text-muted-foreground',
                      (highlight === role || current === role) && 'bg-primary/10'
                    )}
                  >
                    {ROLE_DESCRIPTIONS.get(role)}
                  </td>
                ))}
              </tr>
            )}
          </thead>
          {groups.map(group => (
            <tbody key={group.group}>
              <tr className="bg-muted/30">
                <th
                  scope="rowgroup"
                  colSpan={ROLES.length + 1}
                  className="px-4 py-2 text-left text-[11px] font-semibold uppercase tracking-wider text-muted-foreground"
                >
                  {group.label}
                </th>
              </tr>
              {group.capabilities.map(capability => (
                <tr
                  key={capability}
                  className="border-t border-border/60 transition-colors hover:bg-muted/30"
                >
                  <th scope="row" className="px-4 py-2 text-left">
                    <span className="text-sm font-normal normal-case tracking-normal text-foreground">
                      {capabilityInfo(capability).label}
                    </span>
                  </th>
                  {ROLES.map(role => {
                    const has = roleCaps.get(role)!.has(capability);
                    return (
                      <td
                        key={role}
                        className={cn(
                          'px-4 py-2 text-center',
                          (highlight === role || current === role) && 'bg-primary/5'
                        )}
                      >
                        {has ? (
                          <Check
                            className="mx-auto h-4 w-4 text-emerald-600 dark:text-emerald-400"
                            aria-label="Yes"
                          />
                        ) : (
                          <Minus
                            className="mx-auto h-4 w-4 text-muted-foreground/40"
                            aria-label="No"
                          />
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      </div>
    </div>
  );
}
