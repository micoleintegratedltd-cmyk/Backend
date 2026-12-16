import { ServiceUnavailableError } from '../../../shared/kernel/index.js';
import type { Bank, BankDirectory } from '../application/ports.js';

const URL = 'https://api.paystack.co/bank?country=nigeria&perPage=500';
const TIMEOUT_MS = 15_000;

type Json = Record<string, unknown>;

// Every Nigerian bank and its code, from Paystack's public list, which needs no key. Used only in test mode,
// because Payaza keeps its own list for live keys.
export class PublicBankList implements BankDirectory {
  async listBanks(): Promise<Bank[]> {
    const response = await fetch(URL, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const body = (await response.json().catch(() => ({}))) as Json;
    const list = response.ok && Array.isArray(body['data']) ? (body['data'] as Json[]) : [];

    const banks = new Map<string, Bank>();
    for (const item of list) {
      const { code, name } = item;
      const usable = item['active'] === true && item['is_deleted'] !== true && item['currency'] === 'NGN';
      if (usable && typeof code === 'string' && typeof name === 'string' && !banks.has(code)) {
        banks.set(code, { code, name });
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
