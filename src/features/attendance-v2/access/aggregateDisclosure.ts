// Server-resolved canonical people, never browser-provided filters or office IDs.
// releaseKey binds the exact measure, time range, data snapshot and fixed inputs.
type Release = Readonly<{ releaseKey: string; members: readonly string[] }>;
export type AggregateDisclosure = Readonly<{
  minimumGroupSize: number;
  resultVersion: number;
  fixedSelection: boolean;
  history: 'complete-all-channels' | 'unknown';
  current: Release;
  previous: readonly Release[];
}>;

function key(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.trim() === value;
}

function people(release: Release) {
  if (!release || !key(release.releaseKey) || !Array.isArray(release.members)) return null;
  const ids = new Set<string>();
  for (const id of release.members) {
    if (!key(id) || ids.has(id)) return null;
    ids.add(id);
  }
  return ids;
}

// Only a replay of the exact immutable release or a disjoint population is safe
// here. A policy pass is not a reservation: callers still need serialized release
// history, actor/scope validation, audit and channel-specific consent.
export function permitsAggregateDisclosure(proof: AggregateDisclosure | undefined, resultVersion: number) {
  if (!proof || proof.fixedSelection !== true || proof.history !== 'complete-all-channels'
    || !Array.isArray(proof.previous) || proof.resultVersion !== resultVersion
    || !Number.isSafeInteger(proof.minimumGroupSize) || proof.minimumGroupSize < 2) return false;
  const current = people(proof.current);
  if (!current || current.size < proof.minimumGroupSize) return false;
  for (const previous of proof.previous) {
    const prior = people(previous);
    if (!prior || !prior.size) return false;
    const sameRelease = previous.releaseKey === proof.current.releaseKey;
    if (sameRelease && prior.size !== current.size) return false;
    for (const id of prior) {
      if (current.has(id) !== sameRelease) return false;
    }
  }
  return true;
}
