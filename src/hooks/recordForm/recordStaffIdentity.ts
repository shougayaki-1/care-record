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

export function getStaffNamesById(linkedNames: ReadonlyMap<string, string>, roster: readonly HelperProfile[]): ReadonlyMap<string, string> {
  const names = new Map(linkedNames);
  for (const staff of roster) names.set(staff.id, staff.name);
  return names;
}

export function getActualStaffNames(actualStaffs: readonly ActualStaffInput[], namesById: ReadonlyMap<string, string>): string[] {
  return actualStaffs.flatMap(({ staff_id }) => {
    const name = namesById.get(staff_id);
    return name ? [name] : [];
  });
}

/** Every exact label accounts for at most one name, with no inferred IDs or renames. */
export function getUnresolvedHelperNames(names: readonly string[], knownNames: Iterable<string>): string[] {
  const namesLeft = new Map<string, number>();
  for (const name of knownNames) namesLeft.set(name, (namesLeft.get(name) ?? 0) + 1);
  return names.filter(name => {
    if (!name) return false;
    const count = namesLeft.get(name) ?? 0;
    if (!count) return true;
    namesLeft.set(name, count - 1);
    return false;
  });
}

/** Keep earlier hints, including duplicates, without duplicating the same occurrence on restore. */
export function mergeUnresolvedHelperNames(existing: readonly string[], added: readonly string[]): string[] {
  return [...existing, ...getUnresolvedHelperNames(added, existing)];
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
