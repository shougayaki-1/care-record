type FixedCandidate = Readonly<{ id: string; syntheticYen: number }>;
type GroupOutcome = Readonly<{ group: string; included: string; excluded: readonly string[] }>;
type Result = Readonly<{ status: 'held'; reason: 'unresolved-max-tie' | 'unsupported-total' }> |
  Readonly<{ status: 'selected'; includedFixedIds: readonly string[]; maxGroups: readonly GroupOutcome[]; syntheticFixedExtrasYen: number }>;

const byId = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;

/** Arithmetic only. The official caller verifies inventory and approval before this function; a manual scenario never supplies those proofs. */
export function selectFixedPremiums(fixed: readonly FixedCandidate[], assignedGroup: ReadonlyMap<string, string>): Result {
  const grouped = new Map<string, FixedCandidate[]>();
  const included = new Set<string>();
  const maxGroups: GroupOutcome[] = [];
  const seen = new Set<string>();
  for (const component of fixed) {
    if (seen.has(component.id) || !Number.isSafeInteger(component.syntheticYen) || component.syntheticYen < 0) {
      return { status: 'held', reason: 'unsupported-total' };
    }
    seen.add(component.id);
    const group = assignedGroup.get(component.id);
    if (group === undefined) included.add(component.id);
    else {
      const members = grouped.get(group) ?? [];
      members.push(component);
      grouped.set(group, members);
    }
  }
  for (const [group, members] of [...grouped].sort(([a], [b]) => byId(a, b))) {
    const maximum = members.reduce((highest, member) => Math.max(highest, member.syntheticYen), 0);
    const winners = members.filter(member => member.syntheticYen === maximum);
    if (winners.length !== 1) return { status: 'held', reason: 'unresolved-max-tie' };
    const winner = winners[0];
    included.add(winner.id);
    maxGroups.push({ group, included: winner.id, excluded: members.filter(x => x !== winner).map(x => x.id) });
  }

  let syntheticFixedExtrasYen = 0;
  for (const component of fixed) {
    if (included.has(component.id)) syntheticFixedExtrasYen += component.syntheticYen;
    if (!Number.isSafeInteger(syntheticFixedExtrasYen)) return { status: 'held', reason: 'unsupported-total' };
  }
  return { status: 'selected', includedFixedIds: [...included].sort(byId), maxGroups, syntheticFixedExtrasYen };
}
