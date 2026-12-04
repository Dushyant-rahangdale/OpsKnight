import type { EvidenceSection } from './evidence';

/** Readiness is derived from an actual worker read, never an identity probe. */
export function capabilityStatus(section: Pick<EvidenceSection, 'status' | 'reason'>): string {
  if (
    section.reason === 'HTTP_401' ||
    section.reason === 'HTTP_403' ||
    section.reason === 'NOT_ALLOWED'
  )
    return 'Permission denied';
  if (section.reason === 'HTTP_429' || section.reason === 'RATE_LIMITED') return 'Rate limited';
  if (section.reason === 'TIMEOUT') return 'Timed out';
  if (section.reason === 'UNSUPPORTED') return 'Unsupported';
  return { ok: 'Verified', empty: 'No matching data', error: 'Failed', skipped: 'Not verified' }[
    section.status
  ];
}
