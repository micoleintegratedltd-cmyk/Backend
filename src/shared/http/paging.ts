import { z } from 'zod';
import { decodeCursor } from '../kernel/index.js';

// The `cursor` query value for cursor-paged lists: the nextCursor from the page before.
export const cursorField = z
  .string()
  .max(300)
  .optional()
  .transform((value, ctx) => {
    if (value === undefined) return undefined;
    const cursor = decodeCursor(value);
    if (!cursor) {
      ctx.addIssue({ code: 'custom', message: 'Use the nextCursor from the previous page.' });
      return z.NEVER;
    }
    return cursor;
  });
