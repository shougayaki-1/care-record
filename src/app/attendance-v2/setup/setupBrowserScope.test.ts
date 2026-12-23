import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readSetupBrowserScope, sameSetupBrowserScope } from './setupBrowserScope';

const mocks = vi.hoisted(() => ({
  permitted: vi.fn(() => true),
  actor: vi.fn(),
  createSessionClient: vi.fn(),
  from: vi.fn(),
  select: vi.fn(),
  eq: vi.fn(),
  maybeSingle: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@/utils/supabase/auth', () => ({ getAuthedUser: mocks.actor, createSessionClient: mocks.createSessionClient }));
const actorId = '50000000-0000-4000-8000-000000000001';
const sessionId = '50000000-0000-4000-8000-000000000002';
const organizationId = '50000000-0000-4000-8000-000000000003';

describe('active browser identity for isolated setup routes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.permitted.mockReturnValue(true);
    mocks.actor.mockResolvedValue({ id: actorId, sessionId, email: 'not-part-of-the-view' });
    mocks.createSessionClient.mockResolvedValue({ from: mocks.from });
    mocks.from.mockReturnValue({ select: mocks.select });
    mocks.select.mockReturnValue({ eq: mocks.eq });
    mocks.eq.mockReturnValue({ maybeSingle: mocks.maybeSingle });
    mocks.maybeSingle.mockResolvedValue({ data: { last_organization_id: organizationId }, error: null });
  });

  it('does not authenticate or retrieve even the workspace selector when OFF', async () => {
    mocks.permitted.mockReturnValue(false);
    expect(await readSetupBrowserScope(mocks.permitted)).toBeNull();
    expect(mocks.actor).not.toHaveBeenCalled();
    expect(mocks.createSessionClient).not.toHaveBeenCalled();
  });

  it('only reads the active cookie account and its exact workspace selection, not role or business data', async () => {
    expect(await readSetupBrowserScope(mocks.permitted)).toStrictEqual({ actorId, sessionId, organizationId });
    expect(mocks.from).toHaveBeenCalledExactlyOnceWith('profiles');
    expect(mocks.select).toHaveBeenCalledExactlyOnceWith('last_organization_id');
    expect(mocks.eq).toHaveBeenCalledExactlyOnceWith('id', actorId);
  });

  it('returns the same unavailability on revoked account, invalid selection, or runtime OFF during the read', async () => {
    mocks.actor.mockRejectedValueOnce(new Error('synthetic session expired'));
    expect(await readSetupBrowserScope(mocks.permitted)).toBeNull();
    expect(mocks.createSessionClient).not.toHaveBeenCalled();
    mocks.maybeSingle.mockResolvedValueOnce({ data: { last_organization_id: '' } });
    expect(await readSetupBrowserScope(mocks.permitted)).toBeNull();
    mocks.actor.mockImplementationOnce(async () => { mocks.permitted.mockReturnValue(false); return { id: actorId, sessionId }; });
    expect(await readSetupBrowserScope(mocks.permitted)).toBeNull();
  });

  it('does not equate another browser session with the same account and workspace', () => {
    const scope = { actorId, organizationId, sessionId };
    expect(sameSetupBrowserScope(scope, { ...scope, sessionId: organizationId })).toBe(false);
  });
});
