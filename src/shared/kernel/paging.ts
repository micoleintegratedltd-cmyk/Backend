// Cursor paging for lists that run newest first. The cursor is the last row's time and id, so the next page
// starts right after it even when new rows arrive in between.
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

// Rows older than the cursor, for a Prisma where clause on models with createdAt and id.
export const olderThan = (cursor: PageCursor | undefined) =>
  cursor ? { OR: [{ createdAt: { lt: cursor.at } }, { createdAt: cursor.at, id: { lt: cursor.id } }] } : {};

// The cursor for the page after this one, or null when this was the last page.
export const nextCursor = <T extends { id: string; createdAt: Date }>(rows: T[], limit: number) => {
  const last = rows.at(-1);
  return rows.length === limit && last ? encodeCursor({ at: last.createdAt, id: last.id }) : null;
};
