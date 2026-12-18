'use client';

import { useCallback, useEffect, useState } from 'react';

const MAX_AGE_MS = 10 * 60 * 1000;
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
type Attempt = { id: string; startedAt: number; state: 'waiting' | 'unverified' };
type Entry = Attempt | { state: 'expired' };
type Snapshot = { key: string; entry: Entry | null; available: boolean };
const expired: Entry = { state: 'expired' };

// Only the opaque correlation ID and its start time are kept in the same tab.
// An expired marker keeps the warning, not the ID; DB checks remain authoritative.
function read(key: string): Entry | null {
  const doc = window.sessionStorage.getItem(key);
  if (doc === null) return null;
  const value = JSON.parse(doc) as Partial<Attempt> | null;
  if (!value || typeof value.id !== 'string' || !UUID_V4.test(value.id)
    || typeof value.startedAt !== 'number' || !Number.isSafeInteger(value.startedAt)
    || value.startedAt > Date.now() || Date.now() - value.startedAt >= MAX_AGE_MS) {
    if (doc !== JSON.stringify(expired)) window.sessionStorage.setItem(key, JSON.stringify(expired));
    return expired;
  }
  return { id: value.id, startedAt: value.startedAt, state: value.state === 'unverified' ? 'unverified' : 'waiting' };
}

function matches(left: Entry | null, right: Entry): boolean {
  return Boolean(left && ('id' in right ? ('id' in left && left.id === right.id) : left.state === 'expired'));
}

export function useReportImageAttempt(userId: string | null, organizationId?: string, reportId?: string | null) {
  const key = userId && organizationId && reportId ? `care-record:image-attempt:1:${userId}:${organizationId}:${reportId}` : null;
  const [state, setState] = useState<Snapshot | null>(null);

  useEffect(() => {
    if (!key) return;
    let live = true;
    queueMicrotask(() => {
      if (!live) return;
      try { setState({ key, entry: read(key), available: true }); }
      catch { setState({ key, entry: null, available: false }); }
    });
    return () => { live = false; };
  }, [key]);

  useEffect(() => {
    if (!key || state?.key !== key || !state.entry || !('id' in state.entry)) return;
    const delay = Math.max(0, state.entry.startedAt + MAX_AGE_MS - Date.now());
    const timer = setTimeout(() => {
      try {
        const entry = read(key);
        setState(prev => prev?.key === key ? { key, entry, available: true } : prev);
      } catch { /* A storage failure must not turn the warning into a new upload. */ }
    }, delay);
    return () => clearTimeout(timer);
  }, [key, state]);

  const begin = useCallback((): Attempt | null => {
    if (!key) return null;
    try {
      const previous = read(key);
      if (previous) {
        setState({ key, entry: previous, available: true });
        return null;
      }
      const entry: Attempt = { id: crypto.randomUUID(), startedAt: Date.now(), state: 'waiting' };
      window.sessionStorage.setItem(key, JSON.stringify(entry));
      setState({ key, entry, available: true });
      return entry;
    } catch { return null; }
  }, [key]);

  const update = useCallback((expected: Entry, updateTo: 'waiting' | 'unverified' | 'clear') => {
    if (!key) return;
    try {
      const actual = read(key);
      if (!matches(actual, expected)) {
        setState(prev => prev?.key === key ? { key, entry: actual, available: true } : prev);
        return;
      }
      const entry = updateTo === 'clear' ? null : 'id' in expected
        ? { ...expected, state: updateTo } : expired;
      if (entry) window.sessionStorage.setItem(key, JSON.stringify(entry));
      else window.sessionStorage.removeItem(key);
      setState(prev => prev?.key === key ? { key, entry, available: true } : prev);
    } catch {
      // Keep the in-memory warning if the durable local update is not confirmed.
    }
  }, [key]);

  const recheck = useCallback((expected: Entry): Attempt | null => {
    if (!key) return null;
    try {
      const actual = read(key);
      if (!matches(actual, expected) || !actual || !('id' in actual)) {
        setState(prev => prev?.key === key ? { key, entry: actual, available: true } : prev);
        return null;
      }
      return actual;
    } catch { return null; }
  }, [key]);

  return { ready: !key || state?.key === key, entry: key && state?.key === key ? state.entry : null,
    available: Boolean(key && state?.key === key && state.available), begin, update, recheck };
}
