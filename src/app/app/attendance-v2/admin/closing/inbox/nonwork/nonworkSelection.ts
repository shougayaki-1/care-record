// A row number refers only to a position in the server-bound preview. It is
// never an identifier, scope, date, proof, or authorization.
export const maxNonworkSelection = 30;

export type NonworkStatus = 'confirmed' | 'unknown' | 'held' | 'unsent' | 'not-selected';
export type NonworkReadback = 'confirmed' | 'unchanged' | 'changed' | 'unverified' | null;

export function selectedNonworkRows(form: FormData, eligible: readonly boolean[]): Set<number> | null {
  const values = form.getAll('selected');
  if (values.length === 0 || values.length > maxNonworkSelection) return null;
  const selected = new Set<number>();
  for (const value of values) {
    if (typeof value !== 'string' || !/^(0|[1-9]\d{0,2})$/.test(value)) return null;
    const index = Number(value);
    if (eligible[index] !== true || selected.has(index)) return null;
    selected.add(index);
  }
  return selected;
}
