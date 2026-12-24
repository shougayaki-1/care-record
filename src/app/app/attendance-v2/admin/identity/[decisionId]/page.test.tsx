import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import IdentityDecisionPage from './page';

const mocks = vi.hoisted(() => ({
  permitted: vi.fn(() => true),
  workspace: vi.fn(),
  read: vi.fn(),
  apply: vi.fn(),
  reauthenticate: vi.fn(),
  notFound: vi.fn(() => { throw new Error('synthetic not found'); }),
}));

vi.mock('next/navigation', () => ({ notFound: mocks.notFound }));
vi.mock('@/features/attendance-v2/access/runtimeSwitch', () => ({ isAttendanceV2RuntimePermitted: mocks.permitted }));
vi.mock('@/features/attendance-v2/identity-canonical/manageCanonicalIdentity', () => ({
  readCanonicalIdentityDecision: mocks.read,
  applyCanonicalIdentityDecision: mocks.apply,
}));
vi.mock('@/utils/supabase/reauth', () => ({ issueAttendanceV2IdentitySetupDecisionReauth: mocks.reauthenticate }));
vi.mock('../../../me/readSelfAttendanceWorkspace', () => ({ readSelfAttendanceWorkspace: mocks.workspace }));

const decisionId = '10000000-0000-4000-8000-000000000001';
const scope = {
  actorId: '10000000-0000-4000-8000-000000000002',
  organizationId: '10000000-0000-4000-8000-000000000003',
};
const decision = { state: 'ready', legacyStaffDisplay: '合成の職員', operation: 'rebind',
  effectiveFrom: '2027-01-01', effectiveUntil: null, modeVersion: 51, canReauthenticateWithPassword: true };
const props = { params: Promise.resolve({ decisionId }) };
const proof = 'a'.repeat(43);

describe('formal identity decision URL (#509)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.permitted.mockReturnValue(true);
    mocks.workspace.mockResolvedValue(scope);
    mocks.read.mockResolvedValue(decision);
    mocks.reauthenticate.mockResolvedValue({ token: proof, expiresAt: '2027-01-01T00:00:00Z' });
    mocks.apply.mockResolvedValue({ state: 'applied' });
  });

  it('does not read the route or start auth when runtime is off', async () => {
    mocks.permitted.mockReturnValue(false);
    await expect(IdentityDecisionPage(props)).rejects.toThrow('synthetic not found');
    expect(mocks.workspace).not.toHaveBeenCalled();
    expect(mocks.read).not.toHaveBeenCalled();
    expect(mocks.reauthenticate).not.toHaveBeenCalled();
  });

  it('returns the same not-found for an unavailable decision; renders no detail before permission', async () => {
    mocks.read.mockResolvedValueOnce({ state: 'unavailable' });
    await expect(IdentityDecisionPage(props)).rejects.toThrow('synthetic not found');
    expect(mocks.apply).not.toHaveBeenCalled();
  });

  it('shows a read-only decision when the password method is unavailable', async () => {
    mocks.read.mockResolvedValueOnce({ ...decision, canReauthenticateWithPassword: false });
    const element = await IdentityDecisionPage(props);
    const html = renderToStaticMarkup(element);
    expect(html).toContain(decision.legacyStaffDisplay);
    expect(html).not.toContain('type="password"');
    expect(element.props.applyAction).toBeUndefined();
  });

  it('routes real apply with the exact decision-specific proof only after explicit submit', async () => {
    const element = await IdentityDecisionPage(props);
    const html = renderToStaticMarkup(element);
    expect(html).toContain(decision.legacyStaffDisplay);
    expect(html).not.toContain(scope.actorId);
    expect(mocks.reauthenticate).not.toHaveBeenCalled();
    const form = new FormData();
    form.set('confirm', 'apply-identity');
    form.set('password', 'example');
    expect(await element.props.applyAction('idle', form)).toBe('applied');
    expect(mocks.reauthenticate).toHaveBeenCalledExactlyOnceWith('example', {
      organizationId: scope.organizationId, decisionId, modeVersion: 51,
    });
    expect(mocks.apply).toHaveBeenCalledExactlyOnceWith({
      organizationId: scope.organizationId, decisionId, expectedModeVersion: 51, reauthToken: proof,
    });
  });
});
