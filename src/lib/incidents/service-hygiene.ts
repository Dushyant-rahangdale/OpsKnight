import { z } from 'zod/v3';

/** Per-service incident hygiene settings, shared by the settings card, its server action and v2. */
export const AUTO_RESOLVE_MIN_MINUTES = 30;
export const AUTO_RESOLVE_MAX_MINUTES = 10_080;

export const autoResolveAfterMinutesSchema = z
  .number()
  .int()
  .min(AUTO_RESOLVE_MIN_MINUTES)
  .max(AUTO_RESOLVE_MAX_MINUTES)
  .nullable();

export const UPDATE_REMINDER_MIN_MINUTES = 10;
export const UPDATE_REMINDER_MAX_MINUTES = 1440;

export const updateReminderMinutesSchema = z
  .number()
  .int()
  .min(UPDATE_REMINDER_MIN_MINUTES)
  .max(UPDATE_REMINDER_MAX_MINUTES)
  .nullable();

export const AUTO_REOPEN_MAX_MINUTES = 1440;

export const autoReopenWindowMinutesSchema = z
  .number()
  .int()
  .min(1)
  .max(AUTO_REOPEN_MAX_MINUTES)
  .nullable();

export const ServiceIncidentHygieneSchema = z
  .object({
    autoResolveAfterMinutes: autoResolveAfterMinutesSchema.optional(),
    updateReminderMinutes: updateReminderMinutesSchema.optional(),
    autoReopenWindowMinutes: autoReopenWindowMinutesSchema.optional(),
  })
  .strict();

export type ServiceIncidentHygiene = z.infer<typeof ServiceIncidentHygieneSchema>;

export function formatInactivityWindow(minutes: number): string {
  if (minutes % 1440 === 0) return `${minutes / 1440} d`;
  if (minutes % 60 === 0) return `${minutes / 60} h`;
  return `${minutes} min`;
}
