import { describe, expect, it, vi } from 'vitest';
import { invalidateWorkspaceSession } from './workspaceSessionBoundary';
import { commitRecordChange, refreshRecordFeeds, subscribeRecordFeed } from './recordFeedUpdates';
describe('committed record changes', () => {
  it('refreshes the same organization only after persistence succeeds', async () => {
    const refresh = vi.fn().mockResolvedValue(undefined); const other = vi.fn();
    const stop = subscribeRecordFeed('one', refresh); const stopOther = subscribeRecordFeed('two', other);
    try {
      const result = await commitRecordChange('one', async () => { expect(refresh).not.toHaveBeenCalled(); return { reportId: 'saved' }; });
      expect(result.reportId).toBe('saved'); expect(refresh).toHaveBeenCalledOnce(); expect(other).not.toHaveBeenCalled();
    } finally { stop(); stopOther(); }
  });
  it('refreshes partial batches once and skips batches with no committed rows', async () => {
    const refresh = vi.fn().mockResolvedValue(undefined); const stop = subscribeRecordFeed('one', refresh);
    const anyCommitted = (batch: PromiseSettledResult<string>[]) => batch.some((result) => result.status === 'fulfilled');
    try {
      const partial = await commitRecordChange('one', () => Promise.allSettled([Promise.resolve('saved'), Promise.reject(new Error('failed row'))]), anyCommitted);
      expect(partial.map((result) => result.status)).toEqual(['fulfilled', 'rejected']);
      expect(refresh).toHaveBeenCalledOnce();
      await commitRecordChange('one', () => Promise.allSettled([Promise.reject(new Error('failed row'))]), anyCommitted);
      expect(refresh).toHaveBeenCalledOnce();
    } finally { stop(); }
  });
  it('does not invalidate failed writes or retry a committed write on a read error', async () => {
    const refresh = vi.fn().mockRejectedValue(new Error('read failed')); const stop = subscribeRecordFeed('one', refresh);
    try {
      await expect(commitRecordChange('one', async () => { throw new Error('write failed'); })).rejects.toThrow('write failed');
      expect(refresh).not.toHaveBeenCalled();
      const write = vi.fn().mockResolvedValue('committed');
      await expect(commitRecordChange('one', write)).resolves.toBe('committed');
      expect(write).toHaveBeenCalledOnce(); expect(refresh).toHaveBeenCalledOnce();
    } finally { stop(); }
  });
});

it('does not deliver an old committed operation to either old or new session listeners', async()=>{
  const old=vi.fn().mockResolvedValue(undefined),fresh=vi.fn().mockResolvedValue(undefined);
  const stopOld=subscribeRecordFeed('one',old);
  let finish!:()=>void;
  const pending=commitRecordChange('one',()=>new Promise<string>(resolve=>{finish=()=>resolve('committed');}));
  invalidateWorkspaceSession();
  const stopNew=subscribeRecordFeed('one',fresh);
  try {
    finish();
    await expect(pending).resolves.toBe('committed');
    expect(old).not.toHaveBeenCalled();
    expect(fresh).not.toHaveBeenCalled();
    await commitRecordChange('one',async()=> 'new');
    expect(old).not.toHaveBeenCalled();
    expect(fresh).toHaveBeenCalledOnce();
  } finally {stopOld();stopNew();}
});
it('drops refresh microtasks queued before the auth event without losing current-session refresh',async()=>{
  const refresh=vi.fn().mockResolvedValue(undefined);
  const stop=subscribeRecordFeed('one',refresh);
  try {
    const pending=refreshRecordFeeds('one');
    invalidateWorkspaceSession();
    await pending;
    expect(refresh).not.toHaveBeenCalled();
  } finally {stop();}
});
