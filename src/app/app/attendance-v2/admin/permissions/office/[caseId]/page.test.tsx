import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Page from './page';
import type { ConfirmOfficeGrantCaseAction } from './OfficeGrantCaseScreen';

const adapters = vi.hoisted(() => ({
  permitted: vi.fn(), workspace: vi.fn(), read: vi.fn(), review: vi.fn(), apply: vi.fn(), screen: vi.fn(),
  notFound: vi.fn(() => { throw new Error('synthetic not found'); }),
}));
vi.mock('next/navigation', () => ({ notFound: adapters.notFound }));
vi.mock('@/features/attendance-v2/access/runtimeSwitch', () => ({ isAttendanceV2RuntimePermitted: adapters.permitted }));
vi.mock('../../../../me/readSelfAttendanceWorkspace', () => ({ readSelfAttendanceActiveWorkspace: adapters.workspace }));
vi.mock('@/app/actions/attendanceV2OfficeSettingsAuthority', () => ({
  readAttendanceV2OfficeSettingsGrant: adapters.read,
  confirmAttendanceV2OfficeSettingsGrantReview: adapters.review,
  applyAttendanceV2OfficeSettingsGrant: adapters.apply,
}));
vi.mock('./OfficeGrantCaseScreen', () => ({
  OfficeGrantCaseScreen: ({ view, confirmAction }: { view?: { recipientLabel: string }; confirmAction?: ConfirmOfficeGrantCaseAction }) => {
    adapters.screen(confirmAction);
    return <div>{view?.recipientLabel ?? '合成保留'}</div>;
  },
}));

const id = (tail: string) => '21000000-5000-4000-8000-' + tail.padStart(12, '0');
const organizationId = id('1'), caseId = id('2'), reviewId = id('3');
const active = { actorId: id('4'), organizationId, sessionId: id('5') };
const ticket = {
  status: 'ready', caseId, reviewId, officeId: id('6'), stage: 'review', permission: 'read-office-settings',
  action: 'issue', recipientLabel: '合成対象者', scopeFrom: '2027-01-01', scopeUntil: '2027-02-01',
  validFrom: '2026-12-20', validUntil: '2027-03-01', expiresAt: '2026-12-28T03:00:00Z', canReauthenticateWithPassword: true,
};
const endpoint = { params: Promise.resolve({ caseId }) };

function form() {
  const data = new FormData();
  data.set('intent', 'confirm-office-grant-case');
  data.set('password', 'synthetic password only');
  return data;
}

async function navigate() {
  const html = renderToStaticMarkup(await Page(endpoint));
  const [confirm] = adapters.screen.mock.lastCall ?? [];
  return { html, confirm: confirm as ConfirmOfficeGrantCaseAction | undefined };
}

describe('office authority case links use the existing two Web actions only', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-27T03:00:00Z'));
    adapters.notFound.mockImplementation(() => { throw new Error('synthetic not found'); });
    adapters.permitted.mockReturnValue(true);
    adapters.workspace.mockResolvedValue(active);
    adapters.read.mockResolvedValue(ticket);
    adapters.review.mockResolvedValue({ status: 'confirmed' });
    adapters.apply.mockResolvedValue({ status: 'applied' });
  });
  afterEach(() => vi.restoreAllMocks());

  it('does not call auth/data for an invalid link or when the V2 switch is off', async () => {
    await expect(Page({ params: Promise.resolve({ caseId: 'not-an-issued-reference' }) })).rejects.toThrow('synthetic not found');
    adapters.permitted.mockReturnValue(false);
    await expect(Page(endpoint)).rejects.toThrow('synthetic not found');
    expect(adapters.workspace).not.toHaveBeenCalled();
    expect(adapters.read).not.toHaveBeenCalled();
  });

  it('leaves not-found, unauthorized and mismatched case references indistinguishable', async () => {
    for (const reply of [null, { status: 'denied' }, { ...ticket, caseId: id('9') }]) {
      adapters.read.mockResolvedValueOnce(reply);
      await expect(Page(endpoint)).rejects.toThrow('synthetic not found');
    }
    expect(adapters.screen).not.toHaveBeenCalled();
    expect(adapters.read).toHaveBeenCalledWith({ organizationId, caseId });
  });

  it('does not read a case without a current session and workspace', async () => {
    adapters.workspace.mockResolvedValue({ ...active, sessionId: '' });
    await expect(Page(endpoint)).rejects.toThrow('synthetic not found');
    expect(adapters.read).not.toHaveBeenCalled();
  });

  it('does not disclose a receipt if the workspace, actor, session or switch changes during lookup', async () => {
    for (const field of ['actorId', 'organizationId', 'sessionId'] as const) {
      adapters.workspace.mockResolvedValueOnce(active).mockResolvedValueOnce({ ...active, [field]: id('9') });
      await expect(Page(endpoint)).rejects.toThrow('synthetic not found');
    }
    adapters.read.mockImplementationOnce(async () => {
      adapters.permitted.mockReturnValue(false);
      return ticket;
    });
    await expect(Page(endpoint)).rejects.toThrow('synthetic not found');
    expect(adapters.screen).not.toHaveBeenCalled();
  });

  it('does not render a form for held, expired or password-unavailable states', async () => {
    for (const reply of [{ status: 'held' }, { ...ticket, expiresAt: '2026-12-27T03:00:00Z' }]) {
      adapters.read.mockResolvedValueOnce(reply);
      const result = await navigate();
      expect(result.html).not.toContain(ticket.recipientLabel);
      expect(result.confirm).toBeUndefined();
    }
    adapters.read.mockResolvedValueOnce({ ...ticket, canReauthenticateWithPassword: false });
    const result = await navigate();
    expect(result.html).toContain(ticket.recipientLabel);
    expect(result.confirm).toBeUndefined();
  });

  it('calls only independent review on the review stage and ignores form selectors', async () => {
    const { html, confirm } = await navigate();
    expect(html).toContain(ticket.recipientLabel);
    const data = form();
    data.set('stage', 'apply');
    data.set('organizationId', id('9'));
    data.set('reviewId', id('10'));
    expect(await confirm!('review', data)).toBe('confirmed');
    expect(adapters.review).toHaveBeenCalledExactlyOnceWith({
      organizationId, caseId, reviewId, password: data.get('password'),
    });
    expect(adapters.apply).not.toHaveBeenCalled();
  });

  it('calls only the separate apply action for the prepared responsible actor', async () => {
    adapters.workspace.mockResolvedValue({ ...active, actorId: id('7'), sessionId: id('8') });
    adapters.read.mockResolvedValue({ ...ticket, stage: 'apply', action: 'revoke-grant', permission: 'configure-office-settings' });
    const { confirm } = await navigate();
    expect(await confirm!('review', form())).toBe('applied');
    expect(adapters.apply).toHaveBeenCalledTimes(1);
    expect(adapters.review).not.toHaveBeenCalled();
  });

  it('rejects held, changed roles, changed effects and new sessions at submit without dispatch', async () => {
    const { confirm } = await navigate();
    for (const reply of [
      { status: 'held' }, { ...ticket, stage: 'apply' }, { ...ticket, permission: 'configure-office-settings' },
      { ...ticket, expiresAt: '2026-12-27T03:00:00Z' }, { ...ticket, reviewId: id('9') },
    ]) {
      adapters.read.mockResolvedValueOnce(reply);
      expect(await confirm!('review', form())).toBe('held');
    }
    adapters.workspace.mockResolvedValueOnce({ ...active, sessionId: id('9') });
    expect(await confirm!('review', form())).toBe('denied');
    expect(adapters.review).not.toHaveBeenCalled();
    expect(adapters.apply).not.toHaveBeenCalled();
  });

  it('does not redispatch on an ambiguous result or a repeated client action', async () => {
    const { confirm } = await navigate();
    adapters.review.mockRejectedValueOnce(new Error('dispatched outcome not verified'));
    expect(await confirm!('review', form())).toBe('unknown');
    expect(await confirm!('unknown', form())).toBe('denied');
    expect(adapters.review).toHaveBeenCalledTimes(1);
    expect(adapters.apply).not.toHaveBeenCalled();
  });

  it('treats an unexpected result or session change after dispatch as unknown', async () => {
    const { confirm } = await navigate();
    adapters.review.mockResolvedValueOnce({ status: 'applied' });
    expect(await confirm!('review', form())).toBe('unknown');
    adapters.review.mockImplementationOnce(async () => {
      adapters.workspace.mockResolvedValue({ ...active, sessionId: id('9') });
      return { status: 'confirmed' };
    });
    expect(await confirm!('review', form())).toBe('unknown');
    expect(adapters.apply).not.toHaveBeenCalled();
  });
});
