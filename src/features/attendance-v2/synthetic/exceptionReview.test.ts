import { describe, expect, it } from 'vitest';
import { applySyntheticException } from './exceptionReview';

const observation = { scope: 'worker-1/day-1', cause: 'clock-out', revision: 'r1', kind: 'missing_punch',
  owner: 'worker', priority: 'routine', dueSecond: 20_000 } as const;
const observe = { action: 'observe', observation, expectedPreviousRevision: null } as const;
const read = { action: 'read', scope: observation.scope, cause: observation.cause, expectedRevision: observation.revision } as const;

const first = () => applySyntheticException([], observe).entries;

describe('synthetic attendance exception lifecycle (#289)', () => {
  it('deduplicates repeating observations of the same cause without mixing workers', () => {
    const entries = first();
    expect(applySyntheticException(entries, observe)).toEqual({ status: 'unchanged', entries });
    expect(applySyntheticException(entries, { ...observe, observation: { ...observation, scope: 'worker-2/day-1' } }).entries).toHaveLength(2);
  });

  it('distinguishes reading from resolution and leaves the old snapshot intact', () => {
    const entries = first();
    const seen = applySyntheticException(entries, read);
    expect(seen.entries[0]).toMatchObject({ seen: true, resolved: false });
    expect(entries[0]).toMatchObject({ seen: false, resolved: false });
    const resolved = applySyntheticException(seen.entries, { ...read, action: 'resolve' });
    expect(resolved.entries[0]).toMatchObject({ seen: true, resolved: true });
    expect(applySyntheticException(resolved.entries, observe).entries[0]).toMatchObject({ seen: true, resolved: true });
  });

  it('reopens a cause only on a new known revision and rejects stale read and resolution', () => {
    const closed = applySyntheticException(first(), { ...read, action: 'resolve' }).entries;
    const newRevision = { ...observe, expectedPreviousRevision: 'r1', observation: { ...observation, revision: 'r2', owner: 'reviewer', priority: 'urgent' } } as const;
    const reopened = applySyntheticException(closed, newRevision);
    expect(reopened.entries[0]).toMatchObject({ revision: 'r2', owner: 'reviewer', priority: 'urgent', seen: false, resolved: false });
    expect(applySyntheticException(reopened.entries, { ...read, action: 'resolve' }).status).toBe('changed');
    expect(applySyntheticException(reopened.entries, { ...read, action: 'read' }).status).toBe('changed');
    const stale = { ...newRevision, expectedPreviousRevision: 'r1', observation: { ...newRevision.observation, revision: 'r3' } };
    expect(applySyntheticException(reopened.entries, stale).status).toBe('changed');
  });

  it('rejects conflicting same-version metadata rather than mutating the cause or deadline', () => {
    const entries = first();
    expect(applySyntheticException(entries, { ...observe, observation: { ...observation, dueSecond: 30_000 } }))
      .toEqual({ status: 'changed', entries });
  });
});
