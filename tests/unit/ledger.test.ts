import { describe, expect, it } from 'vitest';
import {
  accounts,
  allocateRefund,
  outgoingByAccount,
  toPostingLines,
  type JournalDraft,
} from '../../src/modules/payments/index.js';

const JOB = '0190a000-0000-7000-8000-000000000001';
const PROVIDER = '0190a000-0000-7000-8000-000000000002';

const draft = (movements: JournalDraft['movements']): JournalDraft => ({
  kind: 'release',
  reference: 'test',
  jobId: JOB,
  memo: null,
  movements,
});

describe('escrow ledger rules', () => {
  it('turns every movement into two lines that add up to zero', () => {
    const lines = toPostingLines(
      draft([
        { from: accounts.escrow(JOB), to: accounts.providerPayable(PROVIDER), amount: 3_600_000 },
        { from: accounts.escrow(JOB), to: accounts.platformRevenue(), amount: 400_000 },
        { from: accounts.escrow(JOB), to: accounts.platformRevenue(), amount: 0 },
      ]),
    );
    expect(lines).toHaveLength(4);
    expect(lines.reduce((sum, line) => sum + line.amount, 0)).toBe(0);
    const outgoing = [...outgoingByAccount(lines).values()];
    expect(outgoing).toEqual([{ account: accounts.escrow(JOB), amount: 4_000_000 }]);
  });

  it('refuses negative, fractional and same-account movements', () => {
    expect(() =>
      toPostingLines(draft([{ from: accounts.escrow(JOB), to: accounts.collections(), amount: -1 }])),
    ).toThrow();
    expect(() =>
      toPostingLines(draft([{ from: accounts.escrow(JOB), to: accounts.collections(), amount: 1.5 }])),
    ).toThrow();
    expect(() =>
      toPostingLines(draft([{ from: accounts.escrow(JOB), to: accounts.escrow(JOB), amount: 10 }])),
    ).toThrow();
  });

  it('never checks the outside-world accounts for a balance', () => {
    const lines = toPostingLines(
      draft([{ from: accounts.collections(), to: accounts.escrow(JOB), amount: 500 }]),
    );
    expect(outgoingByAccount(lines).size).toBe(0);
  });

  it('splits a refund across payments, newest first, and reports what is left over', () => {
    const { parts, unmatched } = allocateRefund(5_000, [
      { id: 'top-up', method: 'bank_transfer', amountKobo: 2_000, refundedKobo: 0 },
      { id: 'deposit', method: 'checkout', amountKobo: 4_000, refundedKobo: 1_000 },
    ]);
    expect(parts).toEqual([
      { paymentId: 'top-up', method: 'bank_transfer', amount: 2_000 },
      { paymentId: 'deposit', method: 'checkout', amount: 3_000 },
    ]);
    expect(unmatched).toBe(0);
    expect(allocateRefund(500, []).unmatched).toBe(500);
  });
});
