import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ExpectedActionError } from '@/utils/errors';
const mocks = vi.hoisted(() => ({ user: vi.fn(), permission: vi.fn(), org: vi.fn(), rpc: vi.fn(), from: vi.fn(), audit: vi.fn() }));
vi.mock('@/utils/supabase/auth', () => ({ getAuthedUser: mocks.user, assertRecordPermission: mocks.permission, assertOrgPermission: mocks.org, assertOrgRole: mocks.org, createSessionClient: async () => ({ rpc: mocks.rpc, from: mocks.from }) }));
vi.mock('@/utils/supabase/audit', () => ({ recordAuditEvent: mocks.audit }));
vi.mock('@/utils/log', () => ({ logError: vi.fn(), serializeError: (error: unknown) => error }));
import { discardReportAutosave, getMyReportHistory, loadReportAutosave, saveReport, saveReportAutosave, softDeleteReports, transitionReports, uploadReportImage } from './reports';
const receipt = {
  recordId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  revisionId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  version: 3, replayed: false,
};
const input = { organizationId: 'org', clientId: 'client', reportId: receipt.recordId, startAt: '2026-10-06T10:00:00+09:00', endAt: '2026-10-06T11:00:00+09:00', status: 'draft' as const, values: {}, expectedVersion: 2, idempotencyKey: '00000000-0000-4000-8000-000000000001' };
function query(data: unknown, error: unknown = null) {
  const q = { select: vi.fn(() => q), eq: vi.fn(() => q), is: vi.fn(() => q), maybeSingle: vi.fn(async () => ({ data, error })) };
  return q;
}
beforeEach(() => { vi.resetAllMocks(); mocks.user.mockResolvedValue({ id: 'actor', sessionId: 'session' }); mocks.permission.mockResolvedValue({ userId: 'actor' }); mocks.org.mockResolvedValue({ userId: 'actor' }); });
describe('versioned report result boundary', () => {
  it('keeps the atomic save payload and replay result, without a second write', async () => {
    mocks.rpc.mockResolvedValue({ data: { ...receipt, replayed: true }, error: null });
    await expect(saveReport(input)).resolves.toMatchObject({ ok: true, data: { reportId: receipt.recordId, version: 3, replayed: true } });
    expect(mocks.rpc).toHaveBeenCalledOnce();
    expect(mocks.rpc).toHaveBeenCalledWith('save_report_versioned', expect.objectContaining({ p_expected_version: 2, p_idempotency_key: input.idempotencyKey, p_session_id: 'session' }));
  });
  it.each([
    { data: {}, error: null },
    { data: [receipt], error: null },
    { data: receipt },
    { data: receipt, error: false },
    { data: { ...receipt, recordId: receipt.revisionId }, error: null },
    { data: { ...receipt, revisionId: 'private text' }, error: null },
    { data: { ...receipt, version: 2 }, error: null },
    { data: { ...receipt, version: 3.5 }, error: null },
    { data: { ...receipt, version: Number.MAX_SAFE_INTEGER + 1 }, error: null },
    { data: { ...receipt, replayed: 'false' }, error: null },
  ])('withholds success and AI creation audit for invalid receipt %#', async (response) => {
    mocks.rpc.mockResolvedValueOnce(response);
    const result = await saveReport({ ...input, auditSource: 'ai_import' });
    expect(result).toMatchObject({ ok: false, error: { code: 'UNEXPECTED_ERROR' } });
    expect(JSON.stringify(result)).not.toContain('private text');
    expect(mocks.rpc).toHaveBeenCalledOnce();
    expect(mocks.audit).toHaveBeenCalledOnce();
    expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({ action: 'report.save', outcome: 'failure' }));
  });

  it('accepts a new report only on a complete receipt and can recover via the same key', async () => {
    const create = { ...input, reportId: null, expectedVersion: 0 };
    mocks.rpc.mockResolvedValueOnce({ data: { ...receipt, recordId: 'undefined' }, error: null })
      .mockResolvedValueOnce({ data: { ...receipt, replayed: true }, error: null });
    expect(await saveReport(create)).toMatchObject({ ok: false });
    expect(mocks.rpc).toHaveBeenCalledOnce();
    expect(await saveReport(create)).toMatchObject({ ok: true, data: { reportId: receipt.recordId, replayed: true } });
    expect(mocks.rpc.mock.calls[1]).toEqual(mocks.rpc.mock.calls[0]);
  });

  it('matches UUIDs case-insensitively and accepts a newer nonconsecutive version', async () => {
    mocks.rpc.mockResolvedValueOnce({ data: { ...receipt, version: 5 }, error: null });
    expect(await saveReport({ ...input, reportId: receipt.recordId.toUpperCase() })).toMatchObject({
      ok: true, data: { reportId: receipt.recordId, revisionId: receipt.revisionId, version: 5, replayed: false },
    });
  });

  it('requires a revision for a normal submission and keeps the original request on explicit retry', async () => {
    const submit = {
      ...input, status: 'pending' as const,
      actualStaffs: [{ staff_id: 'staff' }],
      values: {
        service_time: '1', travel_time: '0.5', travel_cost_yen: 0,
        travel_expenses: [{ staff_id: 'staff', staff_name: '合成担当者', method: 'none', amount_yen: 0 }],
      },
    };
    const staff = { eq: () => staff, select: () => staff, in: async () => ({ data: [{ id: 'staff', name: '合成担当者' }], error: null }) };
    mocks.from.mockReturnValue(staff);
    mocks.rpc.mockResolvedValueOnce({ data: { ...receipt, revisionId: null }, error: null })
      .mockResolvedValueOnce({ data: receipt, error: null });
    expect(await saveReport(submit)).toMatchObject({ ok: false, error: { code: 'UNEXPECTED_ERROR' } });
    expect(mocks.rpc).toHaveBeenCalledOnce();
    expect(await saveReport(submit)).toMatchObject({ ok: true, data: { reportId: receipt.recordId, version: 3 } });
    expect(mocks.rpc.mock.calls[1]).toEqual(mocks.rpc.mock.calls[0]);
  });

  it('accepts the original positive version on a replay before the version check', async () => {
    mocks.rpc.mockResolvedValueOnce({ data: { ...receipt, replayed: true }, error: null });
    expect(await saveReport({ ...input, expectedVersion: receipt.version })).toMatchObject({
      ok: true, data: { version: receipt.version, replayed: true },
    });
  });

  it('returns a conflict code without exposing the current revision or DB text and keeps the failure audit', async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { code: 'CR409', message: '{"currentRevisionId":"private-revision"}' } });
    const result = await saveReport(input);
    expect(result).toMatchObject({ ok: false, error: { code: 'VERSION_CONFLICT' } });
    expect(JSON.stringify(result)).not.toContain('private-revision');
    expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({ action: 'report.save', outcome: 'failure', sessionId: 'session', details: { attemptedStatus: 'draft', errorType: 'CR409' } }));
  });
  it('classifies the documented permission refusal but keeps similar DB errors unexpected', async () => {
    mocks.rpc.mockResolvedValueOnce({ data: null, error: { code: 'P0001', message: 'access_denied' } })
      .mockResolvedValueOnce({ data: null, error: { code: 'P0001', message: 'access_denied private SQL' } });
    await expect(saveReport(input)).resolves.toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    const result = await saveReport(input);
    expect(result).toMatchObject({ ok: false, error: { code: 'UNEXPECTED_ERROR' } });
    expect(JSON.stringify(result)).not.toContain('private SQL');
  });
  it('returns session refusal before querying or saving', async () => {
    mocks.user.mockRejectedValue(new ExpectedActionError('SESSION_EXPIRED', '再度ログインしてください'));
    await expect(saveReport(input)).resolves.toMatchObject({ ok: false, error: { code: 'SESSION_EXPIRED' } });
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.from).not.toHaveBeenCalled();
  });
  it.each([
    ['save', () => saveReportAutosave({ organizationId: 'org', clientId: 'client', draftKey: input.idempotencyKey, autosaveRevision: 2, payload: {} })],
    ['load', () => loadReportAutosave('org', input.idempotencyKey)],
    ['discard', () => discardReportAutosave('org', input.idempotencyKey)],
  ] as const)('returns a safe refusal if the session expires before the draft %s RPC', async (_, act) => {
    mocks.rpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'permission_denied', details: 'private detail' } });
    const result = await act();
    expect(result).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    expect(JSON.stringify(result)).not.toContain('private detail');
    expect(mocks.rpc).toHaveBeenCalledOnce();
  });
  it.each(['transition', 'deletion'])('does not report success or a success audit after a %s RPC failure', async mode => {
    mocks.rpc.mockResolvedValue({ data: null, error: { code: '42P01', message: 'private_table 権限 column' } });
    const result = mode === 'transition' ? await transitionReports('org', ['report'], 'approve') : await softDeleteReports('org', ['report'], '削除理由');
    expect(result).toMatchObject({ ok: false, error: { code: 'UNEXPECTED_ERROR' } });
    expect(JSON.stringify(result)).not.toContain('private_table');
    expect(mocks.audit).not.toHaveBeenCalled();
  });
  it('retains void-like operation success as result data', async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: null });
    await expect(discardReportAutosave('org', 'draft')).resolves.toEqual({ ok: true, data: { success: true } });
  });
  it('keeps missing staff mapping distinct from a staff lookup failure', async () => {
    mocks.from.mockReturnValueOnce(query(null)).mockReturnValueOnce(query(null, { message: 'private staff failure' }));
    await expect(getMyReportHistory('org')).resolves.toEqual({ ok: true, data: { status: 'staff_mapping_missing', items: [] } });
    await expect(getMyReportHistory('org')).resolves.toMatchObject({ ok: false, error: { code: 'UNEXPECTED_ERROR' } });
  });
});

it.each([
  ['report_image_limit_exceeded', 'VALIDATION_ERROR'],
  ['report_image_rate_limited', 'RATE_LIMITED'],
  ['report_image_limit_exceeded private detail', 'UNEXPECTED_ERROR'],
])('stops before upload when image reservation returns %s', async (message, code) => {
  mocks.from.mockReturnValue(query({ id: 'report', status: 'draft' }));
  mocks.rpc.mockResolvedValue({ data: null, error: { code: 'P0001', message } });
  const form = new FormData();
  form.set('organizationId', 'org'); form.set('reportId', 'report');
  form.set('file', new File(['synthetic'], 'image.png', { type: 'image/png' }));
  const result = await uploadReportImage(form);
  expect(result).toMatchObject({ ok: false, error: { code } });
  expect(JSON.stringify(result)).not.toContain('private detail');
  expect(mocks.rpc).toHaveBeenCalledOnce();
  expect(mocks.audit).not.toHaveBeenCalled();
});

it('passes the reviewed staff ID through the RPC and filters own history by that ID (#760)', async () => {
  const staff = { id: 'staff-2', name: '同名職員' };
  const actualStaffs = [{ staff_id: staff.id, staff_role_id: null }];
  const roster = { eq: () => roster, select: () => roster, in: async () => ({ data: [staff], error: null }) };
  mocks.from.mockReturnValueOnce(roster);
  mocks.rpc.mockResolvedValueOnce({ data: receipt, error: null });
  const values = {
    _helpers: [staff.name], service_time: '1', travel_time: '0.5', travel_cost_yen: 0,
    travel_expenses: [{ staff_id: staff.id, staff_name: staff.name, method: 'none', amount_yen: 0 }],
  };
  expect(await saveReport({ ...input, values, actualStaffs, status: 'pending' })).toMatchObject({ ok: true });
  expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith('save_report_versioned', expect.objectContaining({ p_actual_staffs: actualStaffs }));

  const history = {
    select: () => history, eq: vi.fn(() => history), is: () => history, neq: vi.fn(() => history),
    order: () => history, limit: async () => ({ data: [{
      id: receipt.recordId, start_at: input.startAt, client_id: input.clientId, status: 'pending', helper_id: 'author',
    }], error: null }),
  };
  mocks.from.mockReturnValueOnce(query(staff)).mockReturnValueOnce(history);
  expect(await getMyReportHistory('org')).toMatchObject({ ok: true, data: { items: [{ id: receipt.recordId, authorId: 'author' }] } });
  expect(history.eq).toHaveBeenCalledWith('report_actual_staffs.staff_id', staff.id);
  expect(history.neq).toHaveBeenCalledWith('status', 'draft');
});
