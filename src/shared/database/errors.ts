/** True when Prisma reports a unique-constraint violation (P2002), optionally on a given target. */
export function isUniqueViolation(error: unknown, target?: string): boolean {
  if (typeof error !== 'object' || error === null || (error as { code?: unknown }).code !== 'P2002')
    return false;
  if (!target) return true;
  const meta = (error as { meta?: { target?: unknown; modelName?: string; driverAdapterError?: unknown } })
    .meta;
  return JSON.stringify(meta ?? {}).includes(target);
}
