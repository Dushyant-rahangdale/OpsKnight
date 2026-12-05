/** HTML escaping and link sanitising for server-rendered markup (Jira, Teams, legacy HTML). */

export function escapeHtml(value: unknown): string {
  if (value === null || value === undefined) return '';
  const str = String(value);
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Returns an HTML-escaped http(s)/mailto/tel URL, or '#' for anything else. */
export function sanitizeUrl(url: string | null | undefined): string {
  if (!url) return '#';
  const trimmed = url.trim();
  if (/^(https?:\/\/|mailto:|tel:)/i.test(trimmed)) {
    const unescaped = trimmed.replace(/&amp;/g, '&');
    return escapeHtml(unescaped);
  }
  return '#';
}

const ENTITY_MAP: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&#039;': "'",
  '&#x27;': "'",
};

/** Decodes basic HTML entities for plain-text React rendering (e.g. stored `&gt;` titles). */
export function decodeHtmlEntities(value: string | null | undefined): string {
  if (!value) return '';
  return value.replace(
    /&(?:amp|lt|gt|quot|#0?39|#x27);/gi,
    entity => ENTITY_MAP[entity.toLowerCase()] ?? entity
  );
}
