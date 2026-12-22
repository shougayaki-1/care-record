// #289 synthetic exception state only; no notifications, scheduling, rights or resolution of hours.
type Observation = Readonly<{
  scope: string;
  cause: string;
  revision: string;
  // The future trusted source adapter supplies a monotonic generation for this scope and cause.
  observationGeneration: number;
  kind: 'missing_punch' | 'unconfirmed_interval' | 'conflicting_evidence';
  owner: 'worker' | 'reviewer';
  priority: 'routine' | 'urgent';
  dueSecond: number | null;
}>;
type Entry = Observation & Readonly<{ seen: boolean; resolved: boolean; supersededRevisions: readonly string[] }>;
type Command =
  | Readonly<{ action: 'observe'; expectedPreviousRevision: string | null; observation: Observation }>
  | Readonly<{ action: 'read' | 'resolve'; scope: string; cause: string; expectedRevision: string }>;
type Result = Readonly<{ status: 'applied' | 'unchanged' | 'changed' | 'invalid'; entries: readonly Entry[] }>;

export function applySyntheticException(entries: readonly Entry[], command: Command): Result {
  const identifier = command.action === 'observe' ? command.observation : command;
  if (!identifier.scope.trim() || !identifier.cause.trim()) return { status: 'invalid', entries };
  const index = entries.findIndex(entry => entry.scope === identifier.scope && entry.cause === identifier.cause);
  const old = index < 0 ? undefined : entries[index];
  let next: Entry;
  if (command.action === 'observe') {
    const fact = command.observation;
    if (!fact.revision.trim() || !Number.isSafeInteger(fact.observationGeneration) || fact.observationGeneration < 1
      || (fact.dueSecond !== null && !Number.isSafeInteger(fact.dueSecond))) {
      return { status: 'invalid', entries };
    }
    if (old?.revision === fact.revision) {
      const equivalent = old.observationGeneration === fact.observationGeneration && old.kind === fact.kind
        && old.owner === fact.owner && old.priority === fact.priority && old.dueSecond === fact.dueSecond;
      return { status: equivalent ? 'unchanged' : 'changed', entries };
    }
    if ((old?.revision ?? null) !== command.expectedPreviousRevision) return { status: 'changed', entries };
    // The CAS expectation is not evidence that an observation is newer, and revision IDs have no order.
    // Do not reuse superseded IDs even at a new generation: reads/resolutions pin the original ID.
    if (old && (fact.observationGeneration <= old.observationGeneration || old.supersededRevisions.includes(fact.revision))) {
      return { status: 'changed', entries };
    }
    next = {
      ...fact, seen: false, resolved: false,
      supersededRevisions: old ? [...old.supersededRevisions, old.revision] : [],
    };
  } else {
    if (!old || old.revision !== command.expectedRevision) return { status: 'changed', entries };
    if (command.action === 'read') {
      if (old.seen) return { status: 'unchanged', entries };
      next = { ...old, seen: true };
    } else if (command.action === 'resolve') {
      if (old.resolved) return { status: 'unchanged', entries };
      // Resolving this synthetic case does not certify the actual-work inputs or unlock downstream closing.
      next = { ...old, resolved: true };
    } else return { status: 'invalid', entries };
  }
  return { status: 'applied', entries: index < 0 ? [...entries, next] : entries.map((entry, i) => i === index ? next : entry) };
}
