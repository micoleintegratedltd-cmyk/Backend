import type { Bank, BankDirectory } from '../../src/modules/payments/index.js';

// Stands in for the public bank list the app falls back on while Payaza is in test mode.
export class FixedBankList implements BankDirectory {
  listBanks(): Promise<Bank[]> {
    return Promise.resolve([{ code: '000014', name: 'Access Bank' }]);
  }
}
