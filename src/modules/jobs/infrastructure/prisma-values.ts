import { fromBigInt, type Kobo } from '../../../shared/kernel/index.js';
import type { Prisma } from '../../../generated/prisma/client.js';

// Moves money and JSON between the domain types and the Prisma column types.
export const kobo = (value: bigint | null): Kobo | null => (value === null ? null : fromBigInt(value));
export const big = (value: Kobo | null | undefined) =>
  value === undefined ? undefined : value === null ? null : BigInt(value);
export const json = (value: unknown) => value as Prisma.InputJsonValue;
