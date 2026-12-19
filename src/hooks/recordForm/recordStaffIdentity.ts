import type { ActualStaffInput, HelperProfile } from './types';

type StaffRelation = { name: string } | { name: string }[] | null | undefined;

/** Associate a label with an ID only when both came from the same joined record. */
export function getLinkedStaffNames(rows: readonly { staff_id: string; staff: StaffRelation }[]): ReadonlyMap<string, string> {
  const pairs: Array<[string, string]> = [];
  for (const { staff_id, staff } of rows) {
    const person = Array.isArray(staff) ? staff[0] : staff;
    if (person?.name) pairs.push([staff_id, person.name]);
  }
  return new Map(pairs);
}

/** Never turn names from older reports or drafts into staff IDs. */
export function getUnresolvedHelperNames(names: readonly string[], staffCount: number, knownNames: Iterable<string> = []): string[] {
  const labels = Array.from(knownNames);
  // An older payload can contain stale display names after a rename. When
  // every ID has its own verified label, never recreate an unresolved person
  // from that compatibility data merely because a label changed.
  if (staffCount > 0 && labels.length === staffCount && names.length <= staffCount) return [];

  const namesLeft = new Map<string, number>();
  for (const name of labels) namesLeft.set(name, (namesLeft.get(name) ?? 0) + 1);
  return names.filter(name => {
    if (!name) return false;
    const count = namesLeft.get(name) ?? 0;
    if (!count) return true;
    namesLeft.set(name, count - 1);
    return false;
  });
}

export function selectRecordStaff(
  ids: readonly string[],
  roster: readonly HelperProfile[],
  current: readonly ActualStaffInput[],
): ActualStaffInput[] {
  const available = new Set(roster.map(staff => staff.id));
  const existing = new Map(current.map(staff => [staff.staff_id, staff]));
  return Array.from(new Set(ids)).flatMap(id => {
    const previous = existing.get(id);
    if (previous) return [previous];
    return available.has(id) ? [{ staff_id: id, staff_role_id: null }] : [];
  });
}
