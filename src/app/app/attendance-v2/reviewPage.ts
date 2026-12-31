import { z } from 'zod';

export type ReviewPosition = Readonly<{ id: string | null; reverse: boolean }>;
export const firstReviewPage: ReviewPosition = { id: null, reverse: false };
export type ReviewQuery = Readonly<{ after?: unknown; before?: unknown; from?: unknown }>;
const cursor = z.uuid();
const envelope = z.strictObject({
  rows: z.array(z.unknown()).max(20), next: cursor.nullable(), previous: cursor.nullable(),
});

export function reviewPosition(query: ReviewQuery): ReviewPosition | undefined {
  if (query.after === undefined && query.before === undefined) return firstReviewPage;
  if (query.after !== undefined && query.before !== undefined) return undefined;
  const reverse = query.before !== undefined;
  const parsed = cursor.safeParse(reverse ? query.before : query.after);
  return parsed.success ? { id: parsed.data, reverse } : undefined;
}

export function parseReviewPage<T>(
  value: unknown, limit: number, position: ReviewPosition,
  parseRows: (raw: unknown) => T[] | null, idOf: (row: T) => string,
) {
  const result = envelope.safeParse(value);
  if (!result.success || result.data.rows.length > limit) return null;
  const rows = parseRows(result.data.rows);
  if (!rows || rows.length !== result.data.rows.length) return null;
  const ids = rows.map(idOf);
  if (new Set(ids).size !== ids.length || (position.id !== null && ids.includes(position.id))) return null;
  const next = result.data.next, previous = result.data.previous;
  const full = ids.length === limit, nonemptyContinuation = position.id !== null && ids.length > 0;
  if (next !== ((position.reverse ? nonemptyContinuation : full) ? ids.at(-1) : null) ||
      previous !== ((position.reverse ? full : nonemptyContinuation) ? ids[0] : null)) return null;
  return { rows, next, previous };
}

export function reviewPageHref(path: string, position: ReviewPosition, day?: string, from?: ReviewPosition) {
  const params = new URLSearchParams();
  if (day) params.set('day', day);
  if (position.id) params.set(position.reverse ? 'before' : 'after', position.id);
  // Only a local cursor, never a caller-supplied redirect or private row payload.
  if (from?.id) params.set('from', (from.reverse ? 'b:' : 'a:') + from.id);
  const query = params.toString();
  return query ? path + '?' + query : path;
}

export function previousRequest(raw: unknown): ReviewPosition {
  if (typeof raw !== 'string' || !['a:', 'b:'].includes(raw.slice(0, 2))) return firstReviewPage;
  const parsed = cursor.safeParse(raw.slice(2));
  return parsed.success ? { id: parsed.data, reverse: raw.startsWith('b:') } : firstReviewPage;
}
