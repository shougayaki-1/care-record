import { describe, expect, it, vi } from 'vitest';
import { identityTaskUrl, readIdentityTaskInbox, readIdentityTaskPage, parseIdentityTaskCursor, identityTaskPageUrl } from './identityTaskInbox';

const organizationId = '50900000-0000-4000-8000-000000000001';
const actorId = '50900000-0000-4000-8000-000000000002';
const sessionId = '50900000-0000-4000-8000-000000000003';
const sourceId = '50900000-0000-4000-8000-000000000004';
const caseId = '50900000-0000-4000-8000-000000000005';
const workspace = { organizationId, actorId, sessionId };
const common = { label: '合成職員', effectiveFrom: '2026-06-01', effectiveUntil: '2026-08-01',
  expiresAt: '2999-07-01T12:00:00Z' };
const prepare = { ...common, stage: 'prepare', sourceId, sourceVersion: 2 };
const approved = { status: 'ready', tasks: [prepare] };
function ports() {
  return { permitted: vi.fn(() => true), readWorkspace: vi.fn(async () => workspace),
    readTasks: vi.fn(async (): Promise<unknown> => approved) };
}

describe('ordinary additional identity task guard', () => {
  it('does not fetch while OFF', async () => {
    const p = ports(); p.permitted.mockReturnValue(false);
    expect(await readIdentityTaskInbox(p)).toBeNull(); expect(p.readTasks).not.toHaveBeenCalled();
  });
  it('only accepts current workspace and two identical bounded replies', async () => {
    const p = ports();
    const read = await readIdentityTaskInbox(p);
    expect(read?.tasks).toEqual([prepare]); expect(p.readTasks).toHaveBeenCalledTimes(2);
    expect(p.readTasks).toHaveBeenCalledWith(organizationId);
  });
  it('denies changed stage/content, invalid or extra identifiers', async () => {
    const p = ports();
    p.readTasks.mockResolvedValueOnce(approved).mockResolvedValueOnce({ status: 'ready',
      tasks: [{ ...common, stage: 'review', caseId }] });
    expect(await readIdentityTaskInbox(p)).toBeNull();
    p.readTasks.mockResolvedValue({ status: 'ready', tasks: [{ ...prepare, documentFingerprint: 'secret' }] });
    expect(await readIdentityTaskInbox(p)).toBeNull();
  });
  it('denies changed workspace and expired or over-limit lists', async () => {
    const p = ports();
    p.readWorkspace.mockResolvedValueOnce(workspace).mockResolvedValueOnce({ ...workspace, sessionId: actorId });
    expect(await readIdentityTaskInbox(p)).toBeNull();
    p.readTasks.mockResolvedValue({ status: 'ready', tasks: [{ ...prepare, expiresAt: '2000-01-01T00:00:00Z' }] });
    expect(await readIdentityTaskInbox(p)).toBeNull();
    p.readTasks.mockResolvedValue({ status: 'ready', tasks: Array(21).fill(prepare) });
    expect(await readIdentityTaskInbox(p)).toBeNull();
  });
  it('uses existing exact sign/review/apply paths without a source URL', () => {
    expect(identityTaskUrl({ ...common, stage: 'sign', caseId })).toBe('/app/attendance-v2/admin/identity/additional/sign/' + caseId);
    expect(identityTaskUrl({ ...common, stage: 'review', caseId })).toBe('/app/attendance-v2/admin/identity/additional/review/' + caseId);
    expect(identityTaskUrl({ ...common, stage: 'apply', caseId })).toBe('/app/attendance-v2/admin/identity/' + caseId);
  });
});

describe('role-admitted task page', () => {
  const cards = Array.from({length:20}, (_, i) => ({ ...prepare,
    sourceId: '50900000-0000-4000-8000-'+String(100+i).padStart(12,'0') }));
  const next = { id: cards[19].sourceId, stage: 'prepare' as const };
  const page = { status: 'ready', tasks: cards, next };
  const setup = () => ({ ...ports(), readPage: vi.fn(async (): Promise<unknown> => page) });
  it('uses only the last admitted current role card as a continuation', async () => {
    const p=setup();const result=await readIdentityTaskPage(p);
    expect(result?.next).toEqual(next);
    expect(p.readPage).toHaveBeenCalledWith(organizationId,null);
    expect(identityTaskPageUrl(next)).toContain('after='+next.id+'&stage=prepare');
    p.readPage.mockResolvedValue({status:'ready',tasks:[prepare],next:null});
    expect((await readIdentityTaskPage(p,next))?.tasks).toEqual([prepare]);
    expect(p.readPage).toHaveBeenLastCalledWith(organizationId,next);
  });
  it('rejects raw or wrong-stage cursor and extra counts', async () => {
    const p=setup();
    p.readPage.mockResolvedValue({...page,next:{id:caseId,stage:'prepare'}});
    expect(await readIdentityTaskPage(p)).toBeNull();
    p.readPage.mockResolvedValue({...page,next:{id:next.id,stage:'review'}});
    expect(await readIdentityTaskPage(p)).toBeNull();
    p.readPage.mockResolvedValue({...page,rawCount:45});
    expect(await readIdentityTaskPage(p)).toBeNull();
  });
  it('rejects stale or changed native pages, allows an empty admitted continuation', async () => {
    const p=setup();
    p.readPage.mockResolvedValueOnce(page).mockResolvedValueOnce(null);
    expect(await readIdentityTaskPage(p,next)).toBeNull();
    p.readPage.mockResolvedValue({status:'ready',tasks:[],next:null});
    expect((await readIdentityTaskPage(p,next))?.tasks).toEqual([]);
    expect(await readIdentityTaskPage(p)).toBeNull();
  });
  it('rejects malformed cursor before reading, final workspace switch, and OFF', async () => {
    const p=setup();
    expect(parseIdentityTaskCursor(undefined,undefined)).toBeNull();
    expect(parseIdentityTaskCursor([sourceId], 'prepare')).toBeUndefined();
    expect(parseIdentityTaskCursor(sourceId,undefined)).toBeUndefined();
    expect(await readIdentityTaskPage(p,{id:'bad',stage:'prepare'})).toBeNull();
    expect(p.readPage).not.toHaveBeenCalled();
    p.readWorkspace.mockResolvedValueOnce(workspace).mockResolvedValueOnce(workspace)
      .mockResolvedValueOnce({...workspace,sessionId:actorId});
    expect(await readIdentityTaskPage(p)).toBeNull();
    p.readPage.mockClear();p.permitted.mockReturnValue(false);
    expect(await readIdentityTaskPage(p)).toBeNull();
    expect(p.readPage).not.toHaveBeenCalled();
  });
});
