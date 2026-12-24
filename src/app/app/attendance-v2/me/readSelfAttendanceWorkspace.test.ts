import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readSelfAttendanceActiveWorkspace, readSelfAttendanceWorkspace } from './readSelfAttendanceWorkspace';

const mocks = vi.hoisted(() => ({
  actor: vi.fn(),
  sessionClient: vi.fn(),
  from: vi.fn(),
  select: vi.fn(),
  eq: vi.fn(),
  maybeSingle: vi.fn(),
}));
vi.mock('@/utils/supabase/auth', () => ({ getAuthedUser: mocks.actor, createSessionClient: mocks.sessionClient }));

beforeEach(() => {
  vi.resetAllMocks();
  mocks.actor.mockResolvedValue({ id: 'synthetic-self', sessionId: 'synthetic-session' });
  mocks.sessionClient.mockResolvedValue({ from: mocks.from });
  mocks.from.mockReturnValue({ select: mocks.select });
  mocks.select.mockReturnValue({ eq: mocks.eq });
  mocks.eq.mockReturnValue({ maybeSingle: mocks.maybeSingle });
  mocks.maybeSingle.mockResolvedValue({ data: { last_organization_id: 'synthetic-org' }, error: null });
});

describe('readSelfAttendanceWorkspace', () => {
  it('only reads the server-authenticated actor’s stored workspace selector', async () => {
    expect(await readSelfAttendanceWorkspace()).toEqual({ actorId: 'synthetic-self', organizationId: 'synthetic-org' });
    expect(mocks.from).toHaveBeenCalledExactlyOnceWith('profiles');
    expect(mocks.select).toHaveBeenCalledExactlyOnceWith('last_organization_id');
    expect(mocks.eq).toHaveBeenCalledExactlyOnceWith('id', 'synthetic-self');
  });

  it('does not open a profile query after a missing or expired session', async () => {
    mocks.actor.mockRejectedValue(new Error('synthetic reject'));
    expect(await readSelfAttendanceWorkspace()).toBeNull();
    expect(mocks.sessionClient).not.toHaveBeenCalled();
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it('does not infer a workspace after an absent row or failed read', async () => {
    mocks.maybeSingle.mockResolvedValueOnce({ data: null });
    mocks.maybeSingle.mockResolvedValueOnce({ data: { last_organization_id: 'untrusted' }, error: new Error('query failed') });
    expect(await readSelfAttendanceWorkspace()).toBeNull();
    expect(await readSelfAttendanceWorkspace()).toBeNull();
  });

  it('uses the active session internally without changing the old selector projection', async () => {
    expect(await readSelfAttendanceActiveWorkspace()).toEqual({
      actorId: 'synthetic-self', organizationId: 'synthetic-org', sessionId: 'synthetic-session',
    });
    mocks.actor.mockResolvedValueOnce({ id: 'synthetic-self', sessionId: '' });
    mocks.sessionClient.mockClear();
    expect(await readSelfAttendanceActiveWorkspace()).toBeNull();
    expect(mocks.sessionClient).not.toHaveBeenCalled();
  });

});
