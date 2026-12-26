// Proposal JSON preserves UUID casing, while PostgreSQL returns lowercase UUID references.
export function shiftReferenceName(items: Array<{ id: string; name: string | null }>, value: string) {
  const id = value.toLowerCase();
  const matches = items.filter(item => item.id.toLowerCase() === id);
  return matches.length === 1 ? matches[0].name : null;
}
