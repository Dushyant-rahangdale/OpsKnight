/**
 * Incident SMS text. GSM-7 only, so one segment holds 160 characters (any emoji or curly quote would
 * switch the whole message to UCS-2 and 70 per segment). Fixed parts are placed first and the title
 * gets whatever is left; only when the link alone leaves no room does the page use a second segment.
 */

// GSM 03.38 default alphabet (without the escape character) and its extension table (2 units each).
const GSM_BASIC = new Set(
  '@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&\'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà'
);
const GSM_EXTENDED = new Set('^{}\\[~]|€\f');

export const SMS_SEGMENT_UNITS = 160;
/** Two concatenated GSM-7 segments (153 each, the rest is the concatenation header). */
export const SMS_TWO_SEGMENT_UNITS = 306;
const MIN_TITLE_UNITS = 12;
/** The title is what wakes someone up: shrink the service line before cutting the title below this. */
const READABLE_TITLE_UNITS = 40;
/** Service line budgets tried in order; 0 drops the line. */
const SERVICE_BUDGETS = [24, 12, 0] as const;

export function isGsm7(text: string): boolean {
  for (const char of text) if (!GSM_BASIC.has(char) && !GSM_EXTENDED.has(char)) return false;
  return true;
}

/** Length in GSM-7 septets: extension-table characters cost two. */
export function gsm7Units(text: string): number {
  let units = 0;
  for (const char of text) units += GSM_EXTENDED.has(char) ? 2 : 1;
  return units;
}

export function smsSegments(text: string): number {
  const units = gsm7Units(text);
  return units <= SMS_SEGMENT_UNITS ? 1 : Math.ceil(units / 153);
}

const REPLACEMENTS = new Map<string, string>([
  ['…', '...'],
  ['‘', "'"],
  ['’', "'"],
  ['‚', "'"],
  ['“', '"'],
  ['”', '"'],
  ['„', '"'],
  ['–', '-'],
  ['—', '-'],
  ['•', '-'],
  ['\u00a0', ' '],
]);

/** One line of GSM-7 text: transliterate what we can, drop accents outside GSM, '?' for the rest. */
export function toGsm7Line(text: string): string {
  let out = '';
  for (const raw of text.replace(/\s+/g, ' ').trim()) {
    const char = REPLACEMENTS.get(raw) ?? raw;
    if (isGsm7(char)) {
      out += char;
      continue;
    }
    const plain = char.normalize('NFKD').replace(/[̀-ͯ]/g, '');
    // Emoji and other symbols carry no meaning a pager reader needs; drop them.
    if (isGsm7(plain) && plain) out += plain;
    else if (/\p{L}|\p{N}/u.test(char)) out += '?';
  }
  return out.replace(/ {2,}/g, ' ').trim();
}

/** Trims to `units` GSM-7 septets, ending with "..." when shortened. */
export function trimGsm7(text: string, units: number): string {
  if (gsm7Units(text) <= units) return text;
  if (units <= 3) return '';
  let out = '';
  for (const char of text) {
    if (gsm7Units(out + char) > units - 3) break;
    out += char;
  }
  return `${out.trimEnd()}...`;
}

export type IncidentSmsEvent = 'triggered' | 'acknowledged' | 'resolved' | 'updated';

function heading(event: IncidentSmsEvent, urgency: string): string {
  if (event === 'acknowledged') return 'ACKNOWLEDGED';
  if (event === 'resolved') return 'RESOLVED';
  if (event === 'updated') return 'UPDATED';
  return urgency === 'HIGH' ? 'CRITICAL' : urgency === 'MEDIUM' ? 'ELEVATED' : 'INCIDENT';
}

/**
 * `OpsKnight CRITICAL: <title>\n<service>\nReply 4 123456 to ack, 6 123456 to resolve\n<url>`.
 * The reply line is only for triggered pages on a provider that delivers replies.
 */
export function buildIncidentSms(input: {
  event: IncidentSmsEvent;
  urgency: string;
  title: string;
  service: string;
  url: string;
  replyCode?: string;
}): string {
  const reply =
    input.event === 'triggered' && input.replyCode
      ? `Reply 4 ${input.replyCode} to ack, 6 ${input.replyCode} to resolve`
      : null;
  const head = `OpsKnight ${heading(input.event, input.urgency)}: `;
  const title = toGsm7Line(input.title) || 'Untitled incident';
  const service = toGsm7Line(input.service);
  const url = toGsm7Line(input.url);
  const render = (t: string, s: string) =>
    [`${head}${t}`, ...(s ? [s] : []), ...(reply ? [reply] : []), url].join('\n');
  // Stay in one segment by shortening the service line before giving the page a second part.
  for (const limit of [SMS_SEGMENT_UNITS, SMS_TWO_SEGMENT_UNITS]) {
    const titleUnits = Math.min(gsm7Units(title), READABLE_TITLE_UNITS);
    // A readable title first (the service line gives way), then the shortest title with a service.
    for (const minTitle of [Math.max(titleUnits, MIN_TITLE_UNITS), MIN_TITLE_UNITS]) {
      for (const serviceUnits of SERVICE_BUDGETS) {
        const s = trimGsm7(service, serviceUnits);
        const room = limit - gsm7Units(render('', s));
        if (room >= minTitle) return render(trimGsm7(title, room), s);
      }
    }
  }
  // Only an absurd URL gets here: keep the link and the reply line, drop the service line.
  return render(trimGsm7(title, MIN_TITLE_UNITS), '');
}
