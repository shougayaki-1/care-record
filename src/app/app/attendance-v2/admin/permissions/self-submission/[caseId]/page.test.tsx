import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Page from './page';
import type { ConfirmManualGrantCaseAction } from './ManualGrantCaseScreen';

const ports = vi.hoisted(() => ({
  enabled: vi.fn(), workspace: vi.fn(), rpc: vi.fn(), client: vi.fn(), issue: vi.fn(), screen: vi.fn(), notFound: vi.fn(),
}));
vi.mock('next/navigation', () => ({ notFound: ports.notFound }));
vi.mock('@/features/attendance-v2/access/runtimeSwitch', () => ({ isAttendanceV2RuntimePermitted: ports.enabled }));
vi.mock('@/utils/supabase/auth', () => ({ createSessionClient: ports.client }));
vi.mock('@/utils/supabase/reauth', () => ({ issueAttendanceV2PrivilegeDecisionReauth: ports.issue }));
vi.mock('../../../../me/readSelfAttendanceWorkspace', () => ({ readSelfAttendanceActiveWorkspace: ports.workspace }));
vi.mock('./ManualGrantCaseScreen', () => ({
  ManualGrantCaseScreen: ({ view, initialOutcome, confirmAction }: {
    initialOutcome?: string; view?: { workerLabel: string }; confirmAction?: ConfirmManualGrantCaseAction;
  }) => {
    ports.screen(confirmAction);
    return <div>{view?.workerLabel ?? initialOutcome}</div>;
  },
}));

const id = (n: number) => '21300000-5000-4000-8000-' + n.toString().padStart(12, '0');
const organizationId = id(1), decisionId = id(2), reviewId = id(3), reviewActionId = id(4);
const workerLabel = '合成本人';
const workspace = { organizationId, actorId: id(5), sessionId: id(6) };
const ticket = { status: 'ready', stage: 'review', decisionId, reviewId, reauthDecisionId: reviewActionId,
  operation: 'issue', workerLabel, officeLabel: '合成北事業所', scopeFrom: '2027-01-01', scopeUntil: '2027-02-01',
  expiresAt: '2026-12-28T03:00:00Z', canReauthenticateWithPassword: true };
const endpoint = { params: Promise.resolve({ caseId: decisionId }) };
const password = 'synthetic password';
const token = 'A'.repeat(43);
const read = 'read_attendance_v2_manual_grant_decision';
const review = 'confirm_attendance_v2_manual_grant_review';
const apply = 'apply_attendance_v2_manual_grant_decision';

function flagged() {
  const form = new FormData();
  form.set('intent', 'confirm-manual-initial-grant');
  form.set('password', password);
  return form;
}
function dispatches() {
  return ports.rpc.mock.calls.filter(([name]) => name !== read);
}
async function page() {
  const html = renderToStaticMarkup(await Page(endpoint));
  return { html, confirm: ports.screen.mock.lastCall?.[0] as ConfirmManualGrantCaseAction | undefined };
}

describe('manual initial submission grant case route', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-27T03:00:00Z'));
    ports.enabled.mockReturnValue(true);
    ports.workspace.mockResolvedValue(workspace);
    ports.client.mockResolvedValue({ rpc: ports.rpc });
    ports.issue.mockResolvedValue({ token });
    ports.notFound.mockImplementation(() => { throw new Error('synthetic not found'); });
    ports.rpc.mockImplementation(async (name: string) => ({
      data: name === read ? ticket : { status: name === review ? 'confirmed' : 'applied' },
      error: null,
    }));
  });
  afterEach(() => vi.restoreAllMocks());

  it('does not ask for a session or a case when disabled or malformed', async () => {
    await expect(Page({ params: Promise.resolve({ caseId: 'invalid' }) })).rejects.toThrow('synthetic not found');
    ports.enabled.mockReturnValue(false);
    await expect(page()).rejects.toThrow('synthetic not found');
    expect(ports.workspace).not.toHaveBeenCalled();
    expect(ports.rpc).not.toHaveBeenCalled();
  });

  it('makes unauthorized, malformed provider output and wrong tickets indistinguishable', async () => {
    for (const data of [null, { status: 'denied' }, { ...ticket, decisionId: id(9) }, { ...ticket, reauthDecisionId: decisionId }]) {
      ports.rpc.mockResolvedValueOnce({ data, error: null });
      await expect(page()).rejects.toThrow('synthetic not found');
    }
    expect(ports.screen).not.toHaveBeenCalled();
    expect(ports.issue).not.toHaveBeenCalled();
  });

  it('does not show a case if the current workspace/session changes after initial RPC', async () => {
    ports.workspace.mockResolvedValueOnce(workspace).mockResolvedValueOnce({ ...workspace, sessionId: id(9) });
    await expect(page()).rejects.toThrow('synthetic not found');
    expect(ports.screen).not.toHaveBeenCalled();
  });

  it('cannot confirm for expiry, an unidentified worker, an already completed case, or no password method', async () => {
    for (const data of [{ status: 'confirmed' }, { status: 'applied' }, { ...ticket, canReauthenticateWithPassword: false },
      { ...ticket, expiresAt: '2026-12-27T03:00:00Z' }, { ...ticket, workerLabel: '対象者（登録名を確認できません）' }]) {
      ports.rpc.mockResolvedValueOnce({ data, error: null });
      expect((await page()).confirm).toBeUndefined();
    }
    expect(ports.issue).not.toHaveBeenCalled();
  });

  it('uses a separate password proof action ID for independent review and ignores browser selectors', async () => {
    const { confirm, html } = await page();
    expect(html).toContain(workerLabel);
    expect(html).not.toContain(reviewActionId);
    const form = flagged();
    form.set('stage', 'apply');
    form.set('decisionId', id(9));
    form.set('organizationId', id(9));
    expect(await confirm!('review', form)).toBe('confirmed');
    expect(ports.issue).toHaveBeenCalledExactlyOnceWith(password, { organizationId, decisionId: reviewActionId, reviewId });
    expect(dispatches()).toEqual([[review, { p_organization_id: organizationId, p_decision_id: decisionId,
      p_review_id: reviewId, p_reauth_token: token }]]);
  });

  it('submits the separate responsible actor only to apply, with the case as the proof ID', async () => {
    ports.workspace.mockResolvedValue({ ...workspace, actorId: id(7), sessionId: id(8) });
    ports.rpc.mockImplementation(async (name: string) => ({
      data: name === read ? { ...ticket, stage: 'apply', operation: 'revoke', reauthDecisionId: decisionId } : { status: 'applied' },
      error: null,
    }));
    const { confirm } = await page();
    expect(await confirm!('review', flagged())).toBe('applied');
    expect(ports.issue).toHaveBeenCalledExactlyOnceWith(password, { organizationId, decisionId, reviewId });
    expect(dispatches().map(([name]) => name)).toEqual([apply]);
  });

  it('does not request a password proof if authority or the fixed case changes before submission', async () => {
    const { confirm } = await page();
    ports.rpc.mockResolvedValueOnce({ data: { ...ticket, operation: 'revoke' }, error: null });
    expect(await confirm!('review', flagged())).toBe('held');
    ports.workspace.mockResolvedValueOnce({ ...workspace, actorId: id(9) });
    expect(await confirm!('review', flagged())).toBe('denied');
    expect(ports.issue).not.toHaveBeenCalled();
    expect(dispatches()).toEqual([]);
  });

  it('does not dispatch if the authorization or decision changes during password verification', async () => {
    const { confirm } = await page();
    ports.issue.mockImplementationOnce(async () => {
      ports.rpc.mockResolvedValueOnce({ data: { ...ticket, reviewId: id(8) }, error: null });
      return { token };
    }).mockImplementationOnce(async () => {
      ports.workspace.mockResolvedValueOnce({ ...workspace, organizationId: id(9) });
      return { token };
    });
    expect(await confirm!('review', flagged())).toBe('held');
    expect(await confirm!('review', flagged())).toBe('denied');
    expect(dispatches()).toEqual([]);
  });

  it('closes on unknown after dispatch and does not resubmit', async () => {
    const { confirm } = await page();
    ports.rpc.mockImplementation(async (name: string) => {
      if (name !== read) throw new Error('simulated connection lost');
      return { data: ticket, error: null };
    });
    expect(await confirm!('review', flagged())).toBe('unknown');
    expect(await confirm!('unknown', flagged())).toBe('denied');
    expect(dispatches()).toHaveLength(1);
  });
});
