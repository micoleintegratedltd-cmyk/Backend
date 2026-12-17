import { ServiceUnavailableError } from '../../../shared/kernel/index.js';
import type { Bank, BankDirectory } from '../application/ports.js';

// Payaza's own sheet of Nigerian bank codes, linked from its docs. Its codes are the ones Payaza payouts accept.
const URL =
  'https://docs.google.com/spreadsheets/d/1ZvJBIIHMlqIy0pRYDHL-4PYFpHWXgIYV3lZFSgseV7o/export?format=csv&gid=790657640';
const TIMEOUT_MS = 15_000;

// Splits one CSV row into its fields. A field in quotes can hold a comma.
const fields = (row: string) =>
  [...row.matchAll(/"([^"]*)"|([^,]+)/g)].map((match) => (match[1] ?? match[2] ?? '').trim());

// Every Nigerian bank and its Payaza code, from the sheet Payaza publishes. Used only in test mode, where
// Payaza's bank list API doesn't answer.
export class PublicBankList implements BankDirectory {
  async listBanks(): Promise<Bank[]> {
    const response = await fetch(URL, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    const sheet = response.ok ? await response.text() : '';

    const banks = new Map<string, Bank>();
    for (const row of sheet.split(/\r?\n/).slice(1)) {
      const [code, name] = fields(row);
      if (code && /^\d+$/.test(code) && name && !banks.has(code)) {
        banks.set(code, { code, name: name.replace(/\s+/g, ' ') });
      }
    }
    if (banks.size === 0) {
      throw new ServiceUnavailableError(
        'payment_partner_unavailable',
        'Our payment partner is not accepting requests right now. Try again later.',
      );
    }
    return [...banks.values()];
  }
}
