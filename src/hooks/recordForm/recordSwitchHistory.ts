// The Navigation API isn't available in every browser. Never infer a Back
// destination from history.length or store record identifiers in history.state.
type RecordNavigation = {
  currentEntry: NavigationHistoryEntry | null;
  entries(): NavigationHistoryEntry[];
  traverseTo(key: string): { finished: Promise<unknown> };
};

function recordEntry(entry: NavigationHistoryEntry | undefined | null, clientId: string, draftKey: string) {
  if (!entry?.sameDocument || !entry.url || !entry.id || !entry.key || !draftKey) return;
  const url = new URL(entry.url);
  const keys = url.searchParams.getAll('draftKey');
  if (url.origin === window.location.origin && url.pathname === `/app/record/${clientId}` &&
      keys.length === 1 && keys[0] === draftKey) return entry;
}

export function recordEntryId(clientId: string, draftKey: string) {
  const navigation = (window as Window & { navigation?: RecordNavigation }).navigation;
  return recordEntry(navigation?.currentEntry, clientId, draftKey)?.id;
}

// Only traverse the exact entry captured before our own push. A replace can
// retain its key but changes its id. Cancelled traversal must not redirect.
export function returnToRecordEntry(id: string | undefined, clientId: string, draftKey: string, target: string) {
  if (!id) return;
  const navigation = (window as Window & { navigation?: RecordNavigation }).navigation;
  const current = recordEntry(navigation?.currentEntry, clientId, draftKey);
  if (!navigation || !current || current.index < 1) return;
  const previous = recordEntry(navigation.entries()[current.index - 1], clientId, target);
  if (previous?.id === id) return navigation.traverseTo(previous.key).finished;
}

// A browser Back is safe only for a known in-app predecessor of this draft.
// Do not follow a referrer, an arbitrary return URL, or a cross-document entry.
export function hasRecordListPredecessor(clientId: string, draftKey: string, reports: boolean): boolean {
  try {
    const navigation = (window as Window & { navigation?: RecordNavigation }).navigation;
    const current = recordEntry(navigation?.currentEntry, clientId, draftKey);
    if (!navigation || !current || current.index < 1) return false;
    const previous = navigation.entries()[current.index - 1];
    if (!previous?.sameDocument || !previous.url || previous.index !== current.index - 1) return false;
    const url = new URL(previous.url);
    if (url.origin !== window.location.origin || url.search || url.hash) return false;
    return ['/app', '/app/history', '/app/record', '/app/shifts/my'].includes(url.pathname) ||
      (reports && ['/app/reports', '/app/statistics', '/app/reports/deletion-requests'].includes(url.pathname));
  } catch {
    return false;
  }
}
