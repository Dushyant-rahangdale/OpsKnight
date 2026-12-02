'use client';

import { useTheme } from 'next-themes';
import { useCallback, useRef, useSyncExternalStore } from 'react';
import { notify } from '@/lib/toast';
import { updateThemePreference } from '@/app/theme-actions';
import { isThemeChoice, type ThemeChoice } from '@/lib/theme-preference';
import { useEffectiveTheme, type EffectiveTheme } from '@/hooks/use-effective-theme';

const emptySubscribe = () => () => {};

export type ThemePreferenceState = {
  /** The stored choice; `system` until mounted so SSR and hydration agree. */
  choice: ThemeChoice;
  /** The theme the page is painted in. */
  effective: EffectiveTheme;
  /** What "System" currently resolves to on this device. */
  systemTheme: EffectiveTheme;
  mounted: boolean;
  /** True when the current route pins its theme (e.g. public pages). */
  locked: boolean;
  setChoice: (choice: ThemeChoice) => void;
};

/**
 * Read and change the appearance preference. Changes apply instantly on this
 * device (and other tabs through storage events) and are saved to the account
 * so they follow the user to other browsers and devices. A failed save puts the
 * previous theme back so the page never disagrees with what the next load shows.
 */
export function useThemePreference(): ThemePreferenceState {
  const { theme, systemTheme, forcedTheme, setTheme } = useTheme();
  const effective = useEffectiveTheme();
  const mounted = useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  );

  // The last choice the account accepted, so a failed save can put the page back to it.
  const saved = useRef<ThemeChoice | null>(null);
  const pending = useRef<{ timer: ReturnType<typeof setTimeout> | null; seq: number }>({
    timer: null,
    seq: 0,
  });
  const setChoice = useCallback(
    (next: ThemeChoice) => {
      saved.current ??= isThemeChoice(theme) ? theme : 'system';
      setTheme(next);
      // Arrowing through the options saves once, for where the user stops.
      if (pending.current.timer) clearTimeout(pending.current.timer);
      const seq = ++pending.current.seq;
      pending.current.timer = setTimeout(() => {
        pending.current.timer = null;
        const fail = (message: string) => {
          notify.error(message);
          // Only the newest request may revert; an older failure must not undo a later choice.
          if (seq === pending.current.seq && saved.current) setTheme(saved.current);
        };
        void updateThemePreference({ choice: next })
          .then(result => {
            if (result.ok) saved.current = next;
            else fail(result.error);
          })
          .catch(() => fail('Could not save your appearance preference.'));
      }, 400);
    },
    [setTheme, theme]
  );

  return {
    choice: mounted && isThemeChoice(theme) ? theme : 'system',
    effective,
    systemTheme: systemTheme === 'dark' ? 'dark' : 'light',
    mounted,
    locked: Boolean(forcedTheme),
    setChoice,
  };
}
