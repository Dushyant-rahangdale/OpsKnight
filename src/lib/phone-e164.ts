/** E.164 for an SMS/voice number as the providers are sent it, or '' when it cannot be routed. */
export function formatToE164(phone: string): string {
  if (!phone || typeof phone !== 'string') return '';
  let cleaned = phone
    .replace(/^whatsapp:/i, '')
    .replace(/(?:ext\.?|extension|x)\s*\d+\s*$/i, '')
    .trim();
  if (!cleaned) return '';
  if (cleaned.startsWith('00')) cleaned = `+${cleaned.slice(2).trimStart()}`;
  // International numbers are often written as +44 (0) 7911..., where
  // `(0)` documents the domestic trunk prefix and is not part of E.164.
  // Only remove the explicitly marked trunk prefix; guessing from a bare
  // zero would corrupt countries where a leading zero is significant.
  cleaned = cleaned.replace(/^(\+\s*\d{1,3})\s*\(0\)\s*/, '$1');
  // Country-less national numbers are ambiguous and must be rejected,
  // rather than silently routed through NANP or another guessed country.
  if (!cleaned.startsWith('+')) return '';
  const digits = cleaned.slice(1).replace(/[\s().-]/g, '');
  if (!/^\d{7,15}$/.test(digits) || digits.startsWith('0')) return '';
  return `+${digits}`;
}
