import { describe, expect, it, vi } from 'vitest';
import { readMonthDiscovery } from './monthDiscoveryWeb';

const now = new Date('2026-07-01T00:00:00+09:00');
const firstCursor = '31000000-0000-4000-8000-000000000001';
const secondCursor = '31000000-0000-4000-8000-000000000002';
const actor = { actorId: 'actor-a', organizationId: 'org-a', sessionId: 'session-a' };
const ready = { status: 'ready', months: ['2026-04', '2026-06'], nextCaseId: secondCursor };
const makePorts = () => ({
  permitted: vi.fn(() => true),
  readWorkspace: vi.fn(async () => actor as typeof actor | null),
  readPage: vi.fn(async (org: string, after?: string) => { void org; void after; return ready as unknown; }),
});

describe('scoped actionable month discovery', () => {
  it('returns only sorted admitted month references and exact continuation with two reads', async () => {
    const p = makePorts();
    expect(await readMonthDiscovery(p, firstCursor, now)).toEqual({ months: ['2026-06','2026-04'], nextCaseId: secondCursor });
    expect(p.readPage.mock.calls).toEqual([['org-a',firstCursor],['org-a',firstCursor]]);
  });
  it('keeps continuation for an authorized empty visible page', async () => {
    const p = makePorts();
    p.readPage.mockResolvedValue({ ...ready, months: [] });
    expect(await readMonthDiscovery(p, undefined, now)).toEqual({ months: [], nextCaseId: secondCursor });
  });
  it('never reads if OFF, anonymous or malformed cursor', async () => {
    const disabled = makePorts(); disabled.permitted.mockReturnValue(false);
    expect(await readMonthDiscovery(disabled, undefined, now)).toBeNull();
    expect(disabled.readWorkspace).not.toHaveBeenCalled();
    for (const cursor of [['a'], 'not-a-uuid']) {
      const p = makePorts();
      expect(await readMonthDiscovery(p, cursor, now)).toBeNull();
      expect(p.readPage).not.toHaveBeenCalled();
    }
    const anonymous = makePorts(); anonymous.readWorkspace.mockResolvedValue(null);
    expect(await readMonthDiscovery(anonymous, undefined, now)).toBeNull();
    expect(anonymous.readPage).not.toHaveBeenCalled();
  });
  it('rejects held, future, duplicate, excess or identity-bearing fields and nonprogressing cursor', async () => {
    for (const response of [null, {...ready,status:'held'}, {...ready,months:['2026-07']}, {...ready,months:['2026-04','2026-04']},
      {...ready,months:['2026-04\n']}, {...ready,workerLabel:'forbidden'}, {...ready,nextCaseId:firstCursor},
      {...ready,months:Array.from({length:21},(_,i)=>`202${Math.floor(i/12)}-${String(i%12+1).padStart(2,'0')}`)}]) {
      const p = makePorts(); p.readPage.mockResolvedValue(response);
      expect(await readMonthDiscovery(p, firstCursor, now)).toBeNull();
    }
  });
  it('discards changed page, grant revocation, runtime stop and all workspace identity changes', async () => {
    const changed = makePorts(); changed.readPage.mockResolvedValueOnce(ready).mockResolvedValueOnce({...ready,months:[]});
    expect(await readMonthDiscovery(changed, undefined, now)).toBeNull();
    const revoked = makePorts(); revoked.readPage.mockResolvedValueOnce(ready).mockResolvedValueOnce(null);
    expect(await readMonthDiscovery(revoked, undefined, now)).toBeNull();
    for (const scope of [{actorId:'other'}, {organizationId:'other'}, {sessionId:'other'}]) {
      const p = makePorts();
      p.readWorkspace.mockResolvedValueOnce(actor).mockResolvedValueOnce({...actor,...scope});
      expect(await readMonthDiscovery(p, undefined, now)).toBeNull();
      expect(p.readPage).toHaveBeenCalledTimes(1);
    }
    const stopped = makePorts();
    stopped.readPage.mockImplementationOnce(async()=>{stopped.permitted.mockReturnValue(false);return ready;});
    expect(await readMonthDiscovery(stopped, undefined, now)).toBeNull();
  });
});
