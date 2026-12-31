import { z } from 'zod';

export const cursorQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(25),
  cursor: z.string().min(1).optional()
});

export type CursorQuery = z.infer<typeof cursorQuerySchema>;

export function buildCursorPage<T extends { id: string }>(rows: T[], limit: number) {
  const hasMore = rows.length > limit;
  const data = hasMore ? rows.slice(0, limit) : rows;
  return {
    data,
    pageInfo: {
      hasMore,
      nextCursor: hasMore ? data[data.length - 1]?.id ?? null : null
    }
  };
}
