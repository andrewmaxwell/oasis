import {describe, expect, it} from 'vitest';
import {exportFileName} from './exportFileName.ts';

describe('exportFileName', () => {
  it('pluralises the label and stamps the local date, zero-padded', () => {
    expect(exportFileName('Parent', new Date(2026, 0, 5, 23, 30))).toBe(
      'Parents 2026-01-05',
    );
  });

  it('uses the local day, not the UTC one, late in the evening', () => {
    // 23:59 local is already tomorrow in UTC anywhere west of Greenwich.
    expect(exportFileName('Kid', new Date(2026, 11, 31, 23, 59))).toBe(
      'Kids 2026-12-31',
    );
  });
});
