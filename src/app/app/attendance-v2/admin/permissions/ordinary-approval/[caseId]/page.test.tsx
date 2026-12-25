import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConfirmOrdinaryApproval } from './OrdinaryApprovalCaseView';
import Page from './page';

const ports = vi.hoisted(() => ({
  enabled: vi.fn(), workspace: vi.fn(), rpc: vi.fn(), client: vi.fn(), issue: vi.fn(), screen: vi.fn(), notFound: vi.fn(),
}));
vi.mock('next/navigation', () => ({ notFound: ports.notFound }));
vi.mock('@/features/attendance-v2/access/runtimeSwitch', () => ({ isAttendanceV2RuntimePermitted: ports.enabled }));
vi.mock('@/utils/supabase/auth', () => ({ createSessionClient: ports.client }));
vi.mock('@/utils/supabase/reauth', () => ({ issueAttendanceV2PrivilegeDecisionReauth: ports.issue }));
vi.mock('../../../../me/readSelfAttendanceWorkspace', () => ({ readSelfAttendanceActiveWorkspace: ports.workspace }));
vi.mock('./OrdinaryApprovalCaseView', () => ({
  OrdinaryApprovalCaseView: ({ initialOutcome, view, action }: {
    initialOutcome?: string; view?: Record<string, unknown>; action?: ConfirmOrdinaryApproval;
  }) => {
    ports.screen({ initialOutcome, view, action });
    return <div>{JSON.stringify(view ?? initialOutcome)}</div>;
  },
}));

const id = (n: number) => '21500000-5000-4000-8000-' + n.toString().padStart(12, '0');
const organizationId = id(1), caseId = id(2), reviewId = id(3);
const workspace = { organizationId, actorId: id(4), sessionId: id(5) };
const secret = 'synthetic proof password', token = 'A'.repeat(43);
const template = {
  status: 'ready', stage: 'review', caseId, reviewId, operation: 'attendance-approve', action: 'issue',
  scopeFrom: '2027-01-01', scopeUntil: '2027-02-01', validFrom: '2026-12-26', validUntil: '2027-02-03',
  expiresAt: '2026-12-28T02:00:00+00:00', canReauthenticateWithPassword: true,
  officeLabel: '合成事業所', workerLabel: '合成本人', targetLabel: '合成承認担当者',
};
const route = { params: Promise.resolve({ caseId }) };
const names = {
  read: 'read_attendance_v2_ordinary_approval_case',
  review: 'confirm_attendance_v2_ordinary_approval_case',
  apply: 'apply_attendance_v2_ordinary_approval_case',
};
let current: unknown = template;
let writeReply: unknown = { status: 'confirmed' };

const form = () => {
  const data = new FormData();
  data.set('intent', 'confirm-ordinary-approval-case');
  data.set('password', secret);
  return data;
};
const writes = () => ports.rpc.mock.calls.filter(([name]) => name !== names.read);
async function page() {
  const html = renderToStaticMarkup(await Page(route));
  return { html, action: ports.screen.mock.lastCall?.[0]?.action as ConfirmOrdinaryApproval | undefined };
}

describe('ordinary approval authority protected case route', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-27T01:00:00Z'));
    current = template;
    writeReply = { status: 'confirmed' };
    ports.enabled.mockReturnValue(true);
    ports.workspace.mockResolvedValue(workspace);
    ports.client.mockResolvedValue({ rpc: ports.rpc });
    ports.issue.mockResolvedValue({ token });
    ports.notFound.mockImplementation(() => { throw new Error('masked not found'); });
    ports.rpc.mockImplementation(async (name: string) => ({ data: name === names.read ? current : writeReply, error: null }));
  });
  afterEach(() => vi.restoreAllMocks());

  it('OFF and malformed IDs make no session or RPC calls', async () => {
    await expect(Page({ params: Promise.resolve({ caseId: 'junk' }) })).rejects.toThrow('masked not found');
    ports.enabled.mockReturnValue(false);
    await expect(page()).rejects.toThrow('masked not found');
    expect(ports.workspace).not.toHaveBeenCalled();
    expect(ports.rpc).not.toHaveBeenCalled();
  });

  it('reveals only the fixed, authorized scope and distinct labels, not opaque proof references', async () => {
    const { html, action } = await page();
    expect(action).toBeTypeOf('function');
    expect(html).toContain(template.officeLabel);
    expect(html).toContain(template.workerLabel);
    expect(html).toContain(template.targetLabel);
    expect(html).not.toContain(reviewId);
    expect(html).not.toContain(caseId);
    expect(ports.rpc.mock.calls).toEqual(Array.from({ length: 2 }, () => [names.read, {
      p_case_id: caseId, p_organization_id: organizationId,
    }]));
  });

  it('masks missing authorizations, stale expiries, mismatched IDs and non-approved labels', async () => {
    for (const invalid of [null, { status: 'denied' }, { ...template, caseId: id(9) }, { ...template, reviewId: caseId },
      { ...template, expiresAt: '2026-12-27T01:00:00Z' }, { ...template, workerLabel: null },
      { ...template, targetLabel: '不正\u202e' }, { ...template, evidenceId: id(9) }]) {
      current = invalid;
      await expect(page()).rejects.toThrow('masked not found');
    }
    expect(ports.screen).not.toHaveBeenCalled();
  });

  it.each(['attendance-view-own', 'attendance-request-own-correction', 'attendance-reopen',
    'payroll-allocation-submit-own','payroll-allocation-view-own','payroll-allocation-confirm','payroll-allocation-read'])(
    'accepts only a server-pinned %s case, not an alternate operation in the submitted form',
    async (operation) => {
      current = { ...template, operation };
      const { action } = await page();
      const request = form();
      request.set('operation', 'attendance-finalize');
      expect(ports.screen.mock.lastCall?.[0]?.view?.operation).toBe(operation);
      expect(await action!('ready', request)).toBe('confirmed');
      expect(writes()).toEqual([[names.review, {
        p_organization_id: organizationId, p_case_id: caseId, p_review_id: reviewId, p_reauth_token: token,
      }]]);
      current = { ...template, operation: 'attendance-finalize' };
      expect(await action!('ready', request)).toBe('held');
      expect(writes()).toHaveLength(1);
    },
  );

  it.each(['payroll-export-formal', 'payroll-retrieve-output'])(
    'allows separate independent review of an existing %s revoke, never issue',
    async (operation) => {
      current = { ...template, operation, action: 'issue' };
      await expect(page()).rejects.toThrow('masked not found');
      current = { ...template, operation, action: 'revoke-grant' };
      const { action } = await page();
      expect(await action!('ready', form())).toBe('confirmed');
      expect(writes()).toHaveLength(1);
      expect(writes()[0]?.[0]).toBe(names.review);
    },
  );

  it('only the policy case has no worker or recipient; it cannot revoke a personal grant', async () => {
    current = { ...template, operation: 'ordinary-one-stage', targetLabel: null, workerLabel: null };
    expect((await page()).action).toBeDefined();
    current = { ...(current as object), action: 'revoke-grant' };
    await expect(page()).rejects.toThrow('masked not found');
  });

  it('separates the checked and applied receipts from role denial, held and passwordless views', async () => {
    for (const read of [{ ...template, canReauthenticateWithPassword: false },
      { status: 'held' }, { status: 'applied' }, { status: 'confirmed' }]) {
      current = read;
      expect((await page()).action).toBeUndefined();
    }
    expect(ports.issue).not.toHaveBeenCalled();
  });

  it('keeps the old selection and same-session revocation out of view before rendering', async () => {
    ports.workspace.mockResolvedValueOnce(workspace).mockResolvedValueOnce({ ...workspace, organizationId: id(8) });
    await expect(page()).rejects.toThrow('masked not found');
    expect(ports.rpc).toHaveBeenCalledOnce();
    ports.rpc.mockResolvedValueOnce({ data: template, error: null }).mockResolvedValueOnce({ data: { status: 'held' }, error: null });
    await expect(page()).rejects.toThrow('masked not found');
    expect(ports.screen).not.toHaveBeenCalled();
  });

  it('binds F2 to scoped proof and review-only RPC and never honors extra browser selectors', async () => {
    const { action } = await page();
    const data = form();
    data.set('stage', 'apply');
    data.set('caseId', id(8));
    data.set('organizationId', id(9));
    expect(await action!('ready', data)).toBe('confirmed');
    expect(ports.issue).toHaveBeenCalledExactlyOnceWith(secret, { organizationId, decisionId: caseId, reviewId });
    expect(writes()).toEqual([[names.review, {
      p_organization_id: organizationId, p_case_id: caseId, p_review_id: reviewId, p_reauth_token: token,
    }]]);
  });

  it('only the distinct F1 ticket can apply, with its own case-bound proof', async () => {
    current = { ...template, stage: 'apply', reviewId: caseId };
    writeReply = { status: 'applied' };
    const { action } = await page();
    expect(await action!('ready', form())).toBe('applied');
    expect(ports.issue).toHaveBeenCalledExactlyOnceWith(secret, { organizationId, decisionId: caseId, reviewId: caseId });
    expect(writes()).toEqual([[names.apply, {
      p_organization_id: organizationId, p_case_id: caseId, p_review_id: caseId, p_reauth_token: token,
    }]]);
  });

  it('does not allow old case or actor/session hand-off to invoke a credential check or write', async () => {
    const { action } = await page();
    ports.workspace.mockResolvedValueOnce({ ...workspace, sessionId: id(9) });
    expect(await action!('ready', form())).toBe('held');
    current = { ...template, targetLabel: '別の合成担当者' };
    expect(await action!('ready', form())).toBe('held');
    expect(ports.issue).not.toHaveBeenCalled();
    expect(writes()).toEqual([]);
  });

  it('stops authority loss or expiry after scoped reauthentication without dispatching', async () => {
    const { action } = await page();
    ports.issue.mockImplementationOnce(async () => {
      current = { status: 'denied' };
      return { token };
    });
    expect(await action!('ready', form())).toBe('held');
    current = template;
    ports.issue.mockImplementationOnce(async () => {
      vi.mocked(Date.now).mockReturnValue(Date.parse(template.expiresAt));
      return { token };
    });
    expect(await action!('ready', form())).toBe('held');
    expect(writes()).toEqual([]);
  });

  it('prevents duplicate inputs and rejects an unknown proof before mutating', async () => {
    const { action } = await page();
    const duplicated = form();
    duplicated.append('password', secret);
    expect(await action!('ready', duplicated)).toBe('denied');
    expect(ports.issue).not.toHaveBeenCalled();
    ports.issue.mockResolvedValueOnce({ token: 'not a token' });
    expect(await action!('ready', form())).toBe('held');
    expect(writes()).toEqual([]);
  });

  it('masked or wrong post-dispatch receipt is unknown; it does not retry', async () => {
    const { action } = await page();
    writeReply = { status: 'applied' };
    const result = await action!('ready', form());
    expect(result).toBe('unknown');
    expect(await action!(result, form())).toBe('unknown');
    expect(writes()).toHaveLength(1);
  });

  it('does not display a receipt after the browser actor/session changes during write', async () => {
    const { action } = await page();
    ports.rpc.mockImplementation(async (name: string) => {
      if (name === names.read) return { data: template };
      ports.workspace.mockResolvedValue({ ...workspace, actorId: id(9) });
      return { data: { status: 'confirmed' } };
    });
    expect(await action!('ready', form())).toBe('unknown');
    expect(writes()).toHaveLength(1);
  });
});
