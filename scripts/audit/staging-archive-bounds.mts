import { ArchiveFailure, requireCondition, type Source, type Store } from '../../src/utils/auditArchive/contracts';
import { withinDeadline } from '../../src/utils/auditVerification/deadline';

type ReadStore = Pick<Store, 'list' | 'read'>;

export function stagingDeadline(expires: number) {
  return Math.min(expires, Date.now() + 60_000);
}

export function requireWindow(deadline: number) {
  if (!(Date.now() < deadline)) throw new ArchiveFailure('incomplete');
}

async function bounded<T>(call: (signal: AbortSignal) => Promise<T>, deadline: number, parent?: AbortSignal) {
  const value = await withinDeadline(call, deadline, parent);
  requireWindow(deadline);
  return value;
}

export function stagingStore(reads: ReadStore, deadline: number, writer?: {
  writable: string; store: Pick<Store, 'create'>;
}): Store {
  const readable = (name: string) => name.startsWith('archive/staging/') || name.startsWith('control/staging/');
  const writable = writer?.writable;
  return {
    list(prefix, cursor, parent) {
      requireCondition(readable(prefix));
      return bounded(signal => reads.list(prefix, cursor, signal), deadline, parent);
    },
    read(name, generation, parent) {
      requireCondition(readable(name));
      return bounded(signal => reads.read(name, generation, signal), deadline, parent);
    },
    create(name, bytes, parent) {
      requireCondition(writer && writable && (writable.endsWith('/') ? name.startsWith(writable) : name === writable));
      return bounded(signal => writer.store.create(name, bytes, signal), deadline, parent);
    },
  };
}

export function stagingSource(source: Source, deadline: number, expectedInventory: boolean) {
  let run: string | undefined;
  function sourceCall<T>(call: (signal: AbortSignal) => Promise<T>) {
    return bounded(call, Math.min(deadline, Date.now() + 10_000));
  }
  const scoped: Source = {
    async begin(positions, includeV1) {
      requireCondition(run === undefined && includeV1 === expectedInventory);
      run = await sourceCall(signal => source.begin(positions, includeV1, signal));
      return run;
    },
    page(id, cursor) {
      requireCondition(run && id === run);
      return sourceCall(signal => source.page(id, cursor, signal));
    },
    cache(ordinal, digest) {
      requireCondition(run);
      return sourceCall(signal => source.cache(ordinal, digest, signal));
    },
    async record() {
      requireWindow(deadline);
      requireCondition(run);
      // The publisher's local completion is staging submission only. The
      // legacy source's success audit event belongs to its existing entrypoint.
    },
  };
  return { scoped, currentRun: () => run };
}
