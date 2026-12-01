import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

const actions = vi.hoisted(() => ({
  updateNotificationPreferences: vi.fn(async () => ({ success: true })),
  sendTestNotification: vi.fn(),
}));
vi.mock('@/app/(app)/settings/actions', () => actions);
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock('@/lib/toast', () => ({ notify: { success: vi.fn(), error: vi.fn() } }));

import NotificationPreferencesForm from '@/components/settings/NotificationPreferencesForm';

describe('NotificationPreferencesForm phone autosave', () => {
  it('saves the phone number when the field loses focus, not while it is half typed', async () => {
    render(
      <NotificationPreferencesForm
        emailEnabled
        smsEnabled
        voiceEnabled={false}
        pushEnabled={false}
        whatsappEnabled={false}
        phoneNumber="+15550000000"
      />
    );
    const input = screen.getByLabelText('Phone Number');
    fireEvent.change(input, { target: { value: '+1555' } });
    await new Promise(resolve => setTimeout(resolve, 700));
    expect(actions.updateNotificationPreferences).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: '+15551234567' } });
    fireEvent.blur(input);
    await waitFor(() => expect(actions.updateNotificationPreferences).toHaveBeenCalledTimes(1));
    const form = (actions.updateNotificationPreferences.mock.calls[0] as unknown[])[1] as FormData;
    expect(form.get('phoneNumber')).toBe('+15551234567');
  });
});
