import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Page from './page';
import { ownManualWorkspacePin } from '../ownDayReturn';

const mocks = vi.hoisted(() => ({
  auth: vi.fn(), client: vi.fn(), from: vi.fn(), rpc: vi.fn(), prepareCorrection: vi.fn(),
  notFound: vi.fn(() => { throw new Error('synthetic not found'); }),
}));
vi.mock('next/navigation', () => ({ notFound: mocks.notFound }));
vi.mock('@/utils/supabase/auth', () => ({ getAuthedUser: mocks.auth, createSessionClient: mocks.client }));
// This suite exercises the first-submission transport, not the independent correction authorization lane.
vi.mock('../../../manualRevisionServer', () => ({ prepareManualCorrection: mocks.prepareCorrection }));

const id = (suffix: string) => '21321400-0000-4000-8000-' + suffix.padStart(12, '0');
const actor = { id: id('1'), sessionId: id('2') };
const organizationId = id('3');
const workDate = '2028-02-29';
const params = { params: Promise.resolve({ workDate }) };
const approvedScope = {
  status: 'ready', workDate, modeVersion: 3, grantVersion: 4, bindingVersion: 5, selectionRevision: 6, selectionHeadVersion: 7,
};
const input = {
  requestId: id('4'), confirmComplete: true, rows: [{ kind: 'work', from: '23:59:59', until: '24:00:00' }],
} as const;
const sourcePin = ownManualWorkspacePin({ actorId: actor.id, organizationId, sessionId: actor.sessionId });
const ownContext = { actorId: actor.id, organizationId, staffId: id('9'), projection: 'current', mode: 'formal', modeVersion: 3, grantVersion: 8 };
const ownHref = '/app/attendance-v2/me?month=2028-02&sourceDate=2028-02-29';
let readReply: unknown, submitReply: unknown, contextReply: unknown, actualsAdmission: unknown;
let selectedOrg = organizationId;
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'true');
  readReply = approvedScope;
  selectedOrg = organizationId;
  contextReply = null;
  actualsAdmission = null;
  submitReply = { status: 'submitted', workDate, receiptId: id('5') };
  mocks.auth.mockResolvedValue(actor);
  mocks.prepareCorrection.mockResolvedValue(null);
  mocks.from.mockImplementation(() => ({ select: () => ({ eq: () => ({
    maybeSingle: async () => ({ data: { last_organization_id: selectedOrg }, error: null }),
  }) }) }));
  mocks.client.mockResolvedValue({ rpc: mocks.rpc, from: mocks.from });
  mocks.rpc.mockImplementation(async (name: string) => ({
    data: name === 'read_attendance_v2_manual_initial_day' ? readReply : name === 'read_attendance_v2_self_context' ? contextReply
      : name === 'read_attendance_v2_self_verified_actuals_admission' ? actualsAdmission : submitReply, error: null,
  }));
});
afterEach(() => vi.unstubAllEnvs());

describe('actual first manual own-day route; only verified-session and RPC transport are synthetic', () => {
  it('is disconnected for V2 OFF and uses no database calls', async () => {
    vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'false');
    await expect(Page(params)).rejects.toThrow('synthetic not found');
    expect(mocks.auth).not.toHaveBeenCalled();
    expect(mocks.client).not.toHaveBeenCalled();
    expect(mocks.prepareCorrection).not.toHaveBeenCalled();
  });

  it('renders an executable form only for an exact scoped readiness response', async () => {
    const page = await Page(params);
    const html = renderToStaticMarkup(page);
    expect(html).toContain('自分の勤務を手入力');
    expect(html).toContain('入力内容を確認');
    expect(JSON.stringify(page.props)).not.toMatch(/selectionRevision|bindingVersion|officeId|receiptId/);
    expect(mocks.rpc.mock.calls).toEqual([
      ['read_attendance_v2_manual_initial_day', { p_organization_id: organizationId, p_work_date: workDate }],
      ['read_attendance_v2_self_context', { p_organization_id: organizationId, p_projection: 'current' }],
      ['read_attendance_v2_manual_initial_day', { p_organization_id: organizationId, p_work_date: workDate }],
    ]);
    expect(page.props.returnHref).toBeUndefined();
    expect(mocks.prepareCorrection).not.toHaveBeenCalled();
    readReply = { status: 'submitted', workDate };
    const readback = await Page(params);
    expect(renderToStaticMarkup(readback)).toContain('提出は記録されていますが、現在の承認状況は確認できません。');
    readReply = { status: 'submitted', workDate, decisionState: 'pending' };
    expect(renderToStaticMarkup(await Page(params))).toContain('承認待ちです。提出は記録されていますが、この勤務はまだ承認されていません。');
    expect(readback.props.submitAction).toBeUndefined();
    expect(readback.props.revisionHref).toBeUndefined();
  });

  it('links the submitted day with repeated own-month admission and no preview of its actuals', async () => {
    readReply = { status: 'submitted', workDate, decisionState: 'pending' };
    expect((await Page(params)).props.actualsHref).toBeUndefined();
    mocks.rpc.mockClear();
    actualsAdmission = { month: '2028-02', modeVersion: 3, grantVersion: 12 };
    const page = await Page(params);
    expect(page.props.actualsHref).toBe('/app/attendance-v2/me/actuals?month=2028-02&date=2028-02-29#verified-actuals-selected-title');
    expect(renderToStaticMarkup(page)).toContain('この日の実働と日超過を確認');
    expect(mocks.rpc.mock.calls.filter(([name]) => name.includes('actuals') || name.includes('daily_comparison')))
      .toEqual(Array(2).fill(['read_attendance_v2_self_verified_actuals_admission',
        { p_organization_id: organizationId, p_period_start: '2028-02-01' }]));
  });

  it('links a correction only after its independent authorization on an existing submission', async () => {
    readReply = { status: 'submitted', workDate, decisionState: 'approved' };
    const denied = await Page(params);
    expect(denied.props.revisionHref).toBeUndefined();
    expect(renderToStaticMarkup(denied)).not.toContain('勤務の訂正を確認');
    expect(mocks.prepareCorrection).toHaveBeenCalledExactlyOnceWith({ workDate });

    mocks.prepareCorrection.mockResolvedValue({ view: { workDate, state: 'approved' }, pin: { workspace: sourcePin } });
    const admitted = await Page(params);
    expect(admitted.props.revisionHref).toBe('/app/attendance-v2/me/manual/' + workDate + '/revision');
    expect(renderToStaticMarkup(admitted)).toContain('勤務の訂正を確認');
    expect(admitted.props.submitAction).toBeUndefined();
    expect(mocks.rpc.mock.calls.filter(([name]) => name === 'read_attendance_v2_manual_initial_day')).toEqual(
      Array.from({ length: 4 }, () => ['read_attendance_v2_manual_initial_day', { p_organization_id: organizationId, p_work_date: workDate }]));
  });

  it('admits only independent correction when initial-entry permission is denied', async () => {
    readReply = { status: 'denied' };
    await expect(Page(params)).rejects.toThrow('synthetic not found');
    mocks.prepareCorrection.mockResolvedValue({ view: { workDate, state: 'approved' }, pin: { workspace: sourcePin } });
    const admitted = await Page(params);
    expect(admitted.props.revisionHref).toBe('/app/attendance-v2/me/manual/' + workDate + '/revision');
    expect(admitted.props.submitAction).toBeUndefined();
    expect(renderToStaticMarkup(admitted)).not.toContain('入力内容を確認');
  });

  it('offers the same-day/month return only through an independently confirmed current self scope', async () => {
    contextReply = ownContext;
    const initial = await Page(params);
    expect(initial.props.returnHref).toBe(ownHref);
    expect(renderToStaticMarkup(initial)).toContain('同じ日のマイ勤怠へ戻る');
    expect(mocks.rpc.mock.calls.filter(([name]) => name === 'read_attendance_v2_self_context')).toHaveLength(2);
    readReply = { status: 'submitted', workDate, decisionState: 'remanded', reason: '合成理由' };
    mocks.prepareCorrection.mockResolvedValue({ view: { workDate, state: 'remanded' }, pin: { workspace: sourcePin } });
    const current = await Page(params);
    expect(current.props.returnHref).toBe(ownHref);
    expect(current.props.revisionHref).toBe('/app/attendance-v2/me/manual/' + workDate + '/revision');
    expect(renderToStaticMarkup(current)).toContain('合成理由');
    readReply = { status: 'held' };
    expect((await Page(params)).props.returnHref).toBeUndefined();
  });

  it('cannot reuse another workspace correction authorization or expose an old form on a changed session', async () => {
    readReply = { status: 'submitted', workDate, decisionState: 'approved' };
    mocks.prepareCorrection.mockResolvedValue({ view: { workDate, state: 'approved' }, pin: { workspace: 'a'.repeat(64) } });
    expect((await Page(params)).props.revisionHref).toBeUndefined();
    readReply = approvedScope;
    mocks.rpc.mockImplementation(async (name: string) => {
      if (name === 'read_attendance_v2_self_context') {
        mocks.auth.mockResolvedValue({ ...actor, sessionId: id('10') });
        return { data: ownContext, error: null };
      }
      return { data: readReply, error: null };
    });
    await expect(Page(params)).rejects.toThrow('synthetic not found');
  });

  it.each(['grantVersion', 'bindingVersion', 'selectionRevision', 'selectionHeadVersion'] as const)(
    'holds the form and return when the original %s changes during the separate self admission', async changed => {
      let contexts = 0;
      mocks.rpc.mockImplementation(async (name: string) => {
        if (name === 'read_attendance_v2_self_context') {
          contexts++;
          if (contexts === 2) readReply = { ...approvedScope, [changed]: approvedScope[changed] + 1 };
          return { data: ownContext, error: null };
        }
        return { data: readReply, error: null };
      });
      const element = await Page(params);
      expect(element.props.state).toBe('held');
      expect(element.props.returnHref).toBeUndefined();
      expect(element.props.submitAction).toBeUndefined();
      expect(mocks.rpc.mock.calls.filter(([name]) => name === 'read_attendance_v2_manual_initial_day')).toHaveLength(2);
      expect(mocks.prepareCorrection).not.toHaveBeenCalled();
    },
  );

  it('rejects a revoked original grant after both navigation admissions and does not switch lanes', async () => {
    let contexts = 0;
    mocks.rpc.mockImplementation(async (name: string) => {
      if (name === 'read_attendance_v2_self_context') {
        if (++contexts === 2) readReply = { status: 'denied' };
        return { data: ownContext, error: null };
      }
      return { data: readReply, error: null };
    });
    await expect(Page(params)).rejects.toThrow('synthetic not found');
    expect(mocks.prepareCorrection).not.toHaveBeenCalled();
  });

  it('shows the fresh submitted status, not an old status or inferred version, when reread differs', async () => {
    readReply = { status: 'submitted', workDate, decisionState: 'pending' };
    let contexts = 0;
    mocks.rpc.mockImplementation(async (name: string) => {
      if (name === 'read_attendance_v2_self_context') {
        if (++contexts === 2) readReply = { status: 'submitted', workDate, decisionState: 'remanded', reason: '合成理由' };
        return { data: ownContext, error: null };
      }
      return { data: readReply, error: null };
    });
    const element = await Page(params);
    expect(element.props.review).toEqual({ state: 'remanded', reason: '合成理由' });
    expect(element.props.returnHref).toBeUndefined();
    expect(element.props.submitAction).toBeUndefined();
  });

  it.each(['actor', 'organization', 'session'] as const)(
    'does not render the denied-lane fallback when %s changes during independent correction read', async changed => {
      readReply = { status: 'denied' };
      mocks.prepareCorrection.mockImplementation(async () => {
        if (changed === 'actor') mocks.auth.mockResolvedValue({ ...actor, id: id('10') });
        if (changed === 'session') mocks.auth.mockResolvedValue({ ...actor, sessionId: id('10') });
        if (changed === 'organization') selectedOrg = id('10');
        return { view: { workDate, state: 'approved' }, pin: { workspace: sourcePin } };
      });
      await expect(Page(params)).rejects.toThrow('synthetic not found');
      expect(mocks.rpc.mock.calls.filter(([name]) => name === 'read_attendance_v2_self_context')).toHaveLength(0);
    },
  );

  it('does not admit a correction proof from a different workspace after initial-lane denial', async () => {
    readReply = { status: 'denied' };
    mocks.prepareCorrection.mockResolvedValue({ view: { workDate, state: 'approved' }, pin: { workspace: 'b'.repeat(64) } });
    await expect(Page(params)).rejects.toThrow('synthetic not found');
  });

  it('uses the actual authenticated 214 submission RPC with the fresh server versions and JST midnight endpoint', async () => {
    const page = await Page(params);
    expect(await page.props.submitAction(input)).toBe('submitted');
    const end = Date.parse('2028-03-01T00:00:00+09:00') / 1000;
    expect(mocks.rpc.mock.lastCall).toEqual(['submit_attendance_v2_manual_initial_day', {
      p_organization_id: organizationId, p_work_date: workDate, p_request_id: input.requestId,
      p_mode_version: 3, p_grant_version: 4, p_binding_version: 5, p_selection_revision: 6, p_selection_head_version: 7,
      p_intervals: [{ kind: 'work', startSecond: end - 1, endSecond: end }], p_confirm_complete: true,
    }]);
  });

  it('does not confirm a partial write receipt or start a second submit after a live readback', async () => {
    const page = await Page(params);
    submitReply = { status: 'submitted', workDate };
    expect(await page.props.submitAction(input)).toBe('unknown');
    readReply = { status: 'submitted', workDate };
    expect(await page.props.submitAction(input)).toBe('changed');
    expect(mocks.rpc.mock.calls.filter(([rpc]) => rpc === 'submit_attendance_v2_manual_initial_day')).toHaveLength(1);
  });
});
