// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { exportToCsv } from '@/lib/export-csv';

describe('exportToCsv', () => {
  it('neutralises spreadsheet formulas but keeps numbers', () => {
    let text = '';
    vi.stubGlobal(
      'Blob',
      class {
        constructor(parts: string[]) {
          text = parts.join('');
        }
      }
    );
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
    exportToCsv(
      'events',
      [{ header: 'v', accessor: (r: { v: unknown }) => r.v as string }],
      [{ v: '=HYPERLINK("http://evil")' }, { v: -5 }, { v: '\tcmd' }]
    );
    vi.unstubAllGlobals();
    expect(text).toContain(`"'=HYPERLINK(""http://evil"")"`);
    expect(text).toContain('"-5"');
    // A leading TAB is caught even though trimming would remove it.
    expect(text).toContain(`"'\tcmd"`);
  });
});

describe('sanitizeCsvCell', () => {
  it('neutralises a value that starts with TAB or CR', async () => {
    const { sanitizeCsvCell } = await import('@/lib/csv');
    expect(sanitizeCsvCell('\tcmd')).toBe("'\tcmd");
    expect(sanitizeCsvCell('\rcmd')).toBe("'\rcmd");
    expect(sanitizeCsvCell('plain')).toBe('plain');
  });
});
