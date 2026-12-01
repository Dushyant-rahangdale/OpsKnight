import { describe, expect, it } from 'vitest';
import { ServiceUpdateV2Schema } from '@/lib/api-v2/validation';
import { formatInactivityWindow } from '@/lib/incidents/service-hygiene';

describe('formatInactivityWindow', () => {
  it.each([
    [30, '30 min'],
    [90, '90 min'],
    [60, '1 h'],
    [240, '4 h'],
    [1440, '1 d'],
    [2880, '2 d'],
    [10_080, '7 d'],
  ])('%i minutes reads as %s', (minutes, label) => {
    expect(formatInactivityWindow(minutes)).toBe(label);
  });
});

describe('v2 service update autoResolveAfterMinutes', () => {
  it.each([30, 10_080, null])('accepts %s', value => {
    expect(ServiceUpdateV2Schema.parse({ autoResolveAfterMinutes: value })).toEqual({
      autoResolveAfterMinutes: value,
    });
  });

  it.each([29, 10_081, 61.5, '60'])('rejects %s', value => {
    expect(ServiceUpdateV2Schema.safeParse({ autoResolveAfterMinutes: value }).success).toBe(false);
  });

  it('leaves the setting alone when omitted', () => {
    expect(ServiceUpdateV2Schema.parse({ name: 'Checkout' })).toEqual({ name: 'Checkout' });
  });
});

describe('v2 service update updateReminderMinutes', () => {
  it.each([10, 1440, null])('accepts %s', value => {
    expect(ServiceUpdateV2Schema.parse({ updateReminderMinutes: value })).toEqual({
      updateReminderMinutes: value,
    });
  });

  it.each([9, 1441, 12.5, '30'])('rejects %s', value => {
    expect(ServiceUpdateV2Schema.safeParse({ updateReminderMinutes: value }).success).toBe(false);
  });
});

describe('v2 service update autoReopenWindowMinutes', () => {
  it.each([1, 1440, null])('accepts %s', value => {
    expect(ServiceUpdateV2Schema.parse({ autoReopenWindowMinutes: value })).toEqual({
      autoReopenWindowMinutes: value,
    });
  });

  it.each([0, 1441, 2.5, '30'])('rejects %s', value => {
    expect(ServiceUpdateV2Schema.safeParse({ autoReopenWindowMinutes: value }).success).toBe(false);
  });
});
