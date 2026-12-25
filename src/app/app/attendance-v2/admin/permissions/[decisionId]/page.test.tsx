import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import OfficePrivilegeDecisionPage from './page';

const mocks = vi.hoisted(() => ({
  permitted: vi.fn(() => true),
  workspace: vi.fn(),
  read: vi.fn(),
  confirm: vi.fn(),
  notFound: vi.fn(() => { throw new Error('synthetic not found'); }),
}));
vi.mock('next/navigation', () => ({ notFound: mocks.notFound }));
vi.mock('@/features/attendance-v2/access/runtimeSwitch', () => ({ isAttendanceV2RuntimePermitted: mocks.permitted }));
vi.mock('@/app/actions/attendanceV2Privileges', () => ({
  readAttendanceV2PrivilegeOfficeDecision: mocks.read, confirmAttendanceV2PrivilegeOfficeDecision: mocks.confirm,
}));
vi.mock('../../../me/readSelfAttendanceWorkspace', () => ({ readSelfAttendanceWorkspace: mocks.workspace }));

const decisionId = '10000000-0000-4000-8000-000000000001';
const reviewId = '10000000-0000-4000-8000-000000000002';
const scope = {
  actorId: '10000000-0000-4000-8000-000000000003',
  organizationId: '10000000-0000-4000-8000-000000000004',
};
const review = {
  decisionId, reviewId, action: 'issue', permission: 'read-office-settings',
  employerLabel: '合成雇用主', officeLabel: '合成北事業所', recipientLabel: '合成担当者',
  scopeFrom: '2027-01-01', scopeUntil: '2027-02-01', validFrom: '2027-03-01', validUntil: '2027-04-01',
  reviewExpiresAt: '2026-12-31T15:29:15.000Z', canReauthenticateWithPassword: true,
};
const params = { params: Promise.resolve({ decisionId }) };

describe('formal office privilege decision URL (#510)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.permitted.mockReturnValue(true);
    mocks.workspace.mockResolvedValue(scope);
    mocks.read.mockResolvedValue({ status: 'ready', review });
    mocks.confirm.mockResolvedValue({ status: 'applied' });
  });

  it('fails closed on feature OFF before workspace/read and on an unauthorized decision without detail', async () => {
    mocks.permitted.mockReturnValueOnce(false);
    await expect(OfficePrivilegeDecisionPage(params)).rejects.toThrow('synthetic not found');
    expect(mocks.workspace).not.toHaveBeenCalled();
    expect(mocks.read).not.toHaveBeenCalled();
    mocks.read.mockResolvedValueOnce({ status: 'denied' });
    await expect(OfficePrivilegeDecisionPage(params)).rejects.toThrow('synthetic not found');
    expect(mocks.confirm).not.toHaveBeenCalled();
  });

  it('shows an authorized hold without a password, confirm button, or stale identity', async () => {
    mocks.read.mockResolvedValueOnce({ status: 'held' });
    const html = renderToStaticMarkup(await OfficePrivilegeDecisionPage(params));
    expect(html).toContain('最新の確認が揃っていません');
    expect(html).not.toContain('type="password"');
    expect(html).not.toContain(review.recipientLabel);
    expect(mocks.confirm).not.toHaveBeenCalled();
  });

  it('does not offer a commit button if narrowly scoped password reauthentication is unavailable', async () => {
    mocks.read.mockResolvedValueOnce({ status: 'ready', review: { ...review, canReauthenticateWithPassword: false } });
    const html = renderToStaticMarkup(await OfficePrivilegeDecisionPage(params));
    expect(html).toContain(review.recipientLabel);
    expect(html).not.toContain('type="password"');
    expect(mocks.confirm).not.toHaveBeenCalled();
  });

  it('dispatches one explicit confirmation to the real bound port, not its credentials or review ID to the displayed view', async () => {
    const element = await OfficePrivilegeDecisionPage(params);
    const html = renderToStaticMarkup(element);
    expect(html).toContain(review.recipientLabel);
    expect(html).not.toContain(reviewId);
    expect(html).not.toContain(scope.actorId);
    expect(mocks.confirm).not.toHaveBeenCalled();
    const form = new FormData();
    form.set('confirm', 'apply-office-privilege');
    form.set('password', 'example');
    expect(await element.props.confirmAction('review', form)).toBe('applied');
    expect(mocks.confirm).toHaveBeenCalledExactlyOnceWith({
      organizationId: scope.organizationId, decisionId, reviewId, password: 'example',
    });
  });
});
