// Cursor paging. The cursor is the last row's sort time and id, so the next page starts right after it even
// when rows are added in between. Each list pages in its own order: newest first, oldest first (queues), or
// by last update.
export interface PageCursor {
  at: Date;
  id: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const encodeCursor = (cursor: PageCursor): string =>
  Buffer.from(`${cursor.at.toISOString()}|${cursor.id}`, 'utf8').toString('base64url');

// The cursor's time and id, or null if it isn't one we made.
export function decodeCursor(text: string): PageCursor | null {
  const [iso, id] = Buffer.from(text, 'base64url').toString('utf8').split('|');
  const at = new Date(iso ?? '');
  return Number.isNaN(at.getTime()) || !id || !UUID.test(id) ? null : { at, id };
}

// Prisma where clauses for the rows after the cursor, one per list order.
export const olderThan = (cursor: PageCursor | undefined) =>
  cursor ? { OR: [{ createdAt: { lt: cursor.at } }, { createdAt: cursor.at, id: { lt: cursor.id } }] } : {};

export const newerThan = (cursor: PageCursor | undefined) =>
  cursor ? { OR: [{ createdAt: { gt: cursor.at } }, { createdAt: cursor.at, id: { gt: cursor.id } }] } : {};

export const updatedBefore = (cursor: PageCursor | undefined) =>
  cursor ? { OR: [{ updatedAt: { lt: cursor.at } }, { updatedAt: cursor.at, id: { lt: cursor.id } }] } : {};

// The cursor for the page after this one, or null when this was the last page. Lists sorted by last update
// pass `at` to read updatedAt instead of createdAt.
export function nextCursor<T extends { id: string; createdAt: Date }>(
  rows: T[],
  limit: number,
  at: (row: T) => Date = (row) => row.createdAt,
): string | null {
  const last = rows.at(-1);
  return rows.length === limit && last ? encodeCursor({ at: at(last), id: last.id }) : null;
}
