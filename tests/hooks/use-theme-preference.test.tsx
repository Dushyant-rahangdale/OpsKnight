import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';

const setTheme = vi.hoisted(() => vi.fn());
const updateThemePreference = vi.hoisted(() => vi.fn());
vi.mock('next-themes', () => ({
  useTheme: () => ({ theme: 'light', systemTheme: 'light', forcedTheme: undefined, setTheme }),
}));
vi.mock('@/app/theme-actions', () => ({ updateThemePreference }));
vi.mock('@/hooks/use-effective-theme', () => ({ useEffectiveTheme: () => 'light' }));
vi.mock('@/lib/toast', () => ({ notify: { error: vi.fn() } }));

import { useThemePreference } from '@/hooks/use-theme-preference';

describe('useThemePreference', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it('saves once after arrowing through options and reverts when the save fails', async () => {
    vi.useFakeTimers();
    updateThemePreference.mockResolvedValue({ ok: false, error: 'nope' });
    const { result } = renderHook(() => useThemePreference());

    act(() => {
      result.current.setChoice('dark');
      result.current.setChoice('system');
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });

    expect(updateThemePreference).toHaveBeenCalledTimes(1);
    expect(updateThemePreference).toHaveBeenCalledWith({ choice: 'system' });
    expect(setTheme).toHaveBeenLastCalledWith('light');
  });
});
