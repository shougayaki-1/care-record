import { captureWorkspaceSession } from './workspaceSessionBoundary';

/** One refresh boundary for committed records; no record content is cached here. */
const listeners = new Set<{ organizationId: string; refresh: () => Promise<unknown>; session: AbortSignal }>();

export function subscribeRecordFeed(organizationId: string, refresh: () => Promise<unknown>) {
  const listener = { organizationId, refresh, session: captureWorkspaceSession() };
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export async function refreshRecordFeeds(organizationId: string, session = captureWorkspaceSession()) {
  // A refresh error must never turn a committed save into a failed write.
  await Promise.allSettled([...listeners].filter((listener) => listener.organizationId === organizationId)
    .map((listener) => Promise.resolve().then(() => {
      if (!session.aborted && !listener.session.aborted && session === listener.session && listeners.has(listener)) {
        return listener.refresh();
      }
    })));
}

export async function commitRecordChange<T>(organizationId: string, operation: () => Promise<T>, hasCommittedChange: (result: T) => boolean = () => true): Promise<T> {
  const session = captureWorkspaceSession();
  const result = await operation();
  if (!session.aborted && hasCommittedChange(result)) await refreshRecordFeeds(organizationId, session);
  return result;
}
