import { describe, expect, it } from 'vitest';
import {
  buildIncidentSms,
  gsm7Units,
  isGsm7,
  smsSegments,
  toGsm7Line,
  trimGsm7,
} from '@/lib/notifications/sms-template';

const url = 'https://opsknight.example.com/incidents/cmabc123def456ghi789jkl0';
const base = { urgency: 'HIGH', title: 'Checkout API 5xx', service: 'Payments', url };
const RESERVED = /\b(STOP|START|HELP|YES|INFO|CANCEL|END|QUIT|UNSUBSCRIBE|STOPALL|UNSTOP)\b/i;

describe('GSM-7 helpers', () => {
  it('recognises GSM-7 and counts extension characters as two', () => {
    expect(isGsm7('Hello @ £ é \n')).toBe(true);
    expect(isGsm7('Fire 🔥')).toBe(false);
    expect(isGsm7('…')).toBe(false);
    expect(gsm7Units('a|b{c}€')).toBe(11);
    expect(smsSegments('x'.repeat(160))).toBe(1);
    expect(smsSegments('x'.repeat(161))).toBe(2);
    expect(smsSegments('|'.repeat(81))).toBe(2);
  });

  it('sanitises titles to one GSM-7 line', () => {
    expect(toGsm7Line('🚨 DB “primary” down… – região\nnow')).toBe(
      'DB "primary" down... - regiao now'
    );
    expect(toGsm7Line('数据库')).toBe('???');
    expect(isGsm7(toGsm7Line('Ünïcödé ✓ ⚡ çà'))).toBe(true);
  });

  it('trims by septets with an ASCII ellipsis', () => {
    expect(trimGsm7('abcdefghij', 8)).toBe('abcde...');
    expect(trimGsm7('abc', 8)).toBe('abc');
    expect(gsm7Units(trimGsm7('[[[[[[[[[[', 9))).toBeLessThanOrEqual(9);
  });
});

describe('buildIncidentSms', () => {
  const variants = [
    { event: 'triggered' as const, replyCode: '042117' },
    { event: 'triggered' as const },
    { event: 'acknowledged' as const },
    { event: 'resolved' as const },
    { event: 'updated' as const },
  ];

  it.each(variants)('%o is GSM-7, one segment, branded, no reserved words', variant => {
    const text = buildIncidentSms({ ...base, ...variant });
    expect(isGsm7(text)).toBe(true);
    expect(gsm7Units(text)).toBeLessThanOrEqual(160);
    expect(text.startsWith('OpsKnight ')).toBe(true);
    expect(text.endsWith(url)).toBe(true);
    expect(RESERVED.test(text)).toBe(false);
  });

  it('puts the reply line before the link, only when a code is given for a trigger', () => {
    expect(buildIncidentSms({ ...base, event: 'triggered', replyCode: '042117' })).toBe(
      `OpsKnight CRITICAL: Checkout API 5xx\nPayments\nReply 4 042117 to ack, 6 042117 to resolve\n${url}`
    );
    expect(buildIncidentSms({ ...base, event: 'triggered' })).not.toContain('Reply');
    expect(buildIncidentSms({ ...base, event: 'resolved', replyCode: '042117' })).toBe(
      `OpsKnight RESOLVED: Checkout API 5xx\nPayments\n${url}`
    );
  });

  it('trims a long title and service to stay in one segment', () => {
    const text = buildIncidentSms({
      ...base,
      event: 'triggered',
      replyCode: '042117',
      title: 'Database connection pool exhausted on the primary cluster in ap-south-1 '.repeat(4),
      service: 'Checkout and payments platform (EU and APAC)',
    });
    expect(gsm7Units(text)).toBeLessThanOrEqual(160);
    const [head, service, reply] = text.split('\n');
    expect(head.endsWith('...')).toBe(true);
    expect(service.endsWith('...')).toBe(true);
    expect(reply).toBe('Reply 4 042117 to ack, 6 042117 to resolve');
  });

  it('sanitises a non-GSM title and stays one segment', () => {
    const text = buildIncidentSms({
      ...base,
      event: 'triggered',
      title: '🔥 Ошибка «оплаты» — 支付',
      replyCode: '000001',
    });
    expect(isGsm7(text)).toBe(true);
    expect(smsSegments(text)).toBe(1);
  });

  it('uses two segments only when the link leaves no room, never more', () => {
    const longUrl = `https://ops.example.com/${'a'.repeat(120)}`;
    const text = buildIncidentSms({
      ...base,
      event: 'triggered',
      replyCode: '042117',
      url: longUrl,
    });
    expect(smsSegments(text)).toBe(2);
    expect(text).toContain(longUrl);
    const huge = `https://ops.example.com/${'a'.repeat(260)}`;
    const capped = buildIncidentSms({ ...base, event: 'triggered', url: huge });
    expect(capped).toContain(huge);
  });
});

describe('buildIncidentSms title priority', () => {
  it('shortens a long service line before cutting the title to a stub', () => {
    const text = buildIncidentSms({
      ...base,
      url: 'https://ops.example.com/incidents/cmabc12',
      event: 'triggered',
      replyCode: '042117',
      title: 'Database primary replica lag over 30 seconds in eu-west-1',
      service: 'Checkout and payments platform (EU and APAC)',
    });
    expect(smsSegments(text)).toBe(1);
    const [head, service] = text.split('\n');
    // The service line was cut to its short budget so the title stays readable.
    expect(head).toContain('Database primary replica lag over 30');
    expect(service.length).toBeLessThanOrEqual(12);
  });
});
