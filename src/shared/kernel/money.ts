// Money is counted in kobo (₦1 = 100 kobo) as whole numbers everywhere inside the app and the API.
export type Kobo = number;

export const KOBO_PER_NAIRA = 100;

// A share of an amount, rounded down to whole kobo so the parts never add up to more than the whole.
export const percentOf = (amount: Kobo, percent: number): Kobo => Math.floor((amount * percent) / 100);

// Nigerian VAT. Prices already include it, so the VAT part of a total is 7.5/107.5 of it.
export const VAT_PERCENT = 7.5;
export const vatInside = (totalKobo: Kobo): Kobo =>
  Math.round((totalKobo * VAT_PERCENT) / (100 + VAT_PERCENT));

// Formats kobo for people to read, like 4000000 → "₦40,000" and 4000050 → "₦40,000.50".
export function formatNaira(amount: Kobo): string {
  const naira = amount / KOBO_PER_NAIRA;
  const digits = Number.isInteger(naira) ? 0 : 2;
  return `₦${naira.toLocaleString('en-NG', { minimumFractionDigits: digits, maximumFractionDigits: 2 })}`;
}

// Turns a database bigint into a plain number. Kobo amounts stay far below 2^53.
export const fromBigInt = (value: bigint): Kobo => Number(value);
