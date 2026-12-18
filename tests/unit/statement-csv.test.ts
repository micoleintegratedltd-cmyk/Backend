import { describe, expect, it } from 'vitest';
import { toStatementCsv } from '../../src/modules/payments/index.js';

describe('statement CSV', () => {
  const at = new Date('2026-11-23T10:00:00.000Z');

  it('writes one row per line with amounts in naira', () => {
    const csv = toStatementCsv([
      { createdAt: at, kind: 'earning', jobId: 'job-1', description: 'Job released', amountKobo: 9_016_050 },
      { createdAt: at, kind: 'payout', jobId: null, description: null, amountKobo: -9_016_050 },
    ]);
    expect(csv.trim().split('\n')).toEqual([
      'date,type,job,description,amount_naira',
      '2026-11-23T10:00:00.000Z,earning,job-1,Job released,90160.5',
      '2026-11-23T10:00:00.000Z,payout,,,-90160.5',
    ]);
  });

  it('quotes commas and stops text being read as a spreadsheet formula', () => {
    const csv = toStatementCsv([
      { createdAt: at, kind: 'earning', jobId: null, description: '=HYPERLINK("x"), sofa', amountKobo: 100 },
    ]);
    expect(csv).toContain(`"'=HYPERLINK(""x""), sofa"`);
  });
});
