import { describe, expect, it, vi } from 'vitest';
import { ordinaryPayrollAdjustmentWeb } from './ordinaryPayrollAdjustmentWeb';

vi.mock('server-only', () => ({}));

const id = (n: number) => 'bab00f00-0000-4000-8000-' + n.toString().padStart(12, '0');
const ids = {
  org: id(1), actor: id(2), caseId: id(3), proof: id(4), review: id(5), issuance: id(6),
  request: id(7), old: id(8), revised: id(9),
};
const workspace = { organizationId: ids.org, actorId: ids.actor, sessionId: 'test-session' };
const approval = {
  proofActionId: ids.proof, reviewId: ids.review, expiresAt: '2099-07-01T12:30:00+09:00', periodStart: '2026-06-01',
  priorCloseVersion: 3, attendanceCloseVersion: 4, rateRevision: 2,
  workedSecondsDifference: 3600, grossYenDifference: 1600,
};
const state = { status: 'ready', caseId: ids.caseId, approval: null, canIssue: false, downloadableIssuanceId: null };
const receipt = {
  status: 'retrieved', caseId: ids.caseId, issuanceId: ids.issuance, priorRecordId: ids.old, revisedRecordId: ids.revised,
  workedSecondsDifference: 3600, grossYenDifference: 1600, templateRevision: 'ordinary-payroll-adjustment-nonpayment-v1',
};
function fixture(row: unknown = state) {
  const deps = {
    permitted: vi.fn(() => true),
    workspace: vi.fn<() => Promise<unknown>>().mockResolvedValue(workspace),
    read: vi.fn<() => Promise<unknown>>().mockResolvedValue(row),
    proof: vi.fn<() => Promise<{ token: string }>>().mockResolvedValue({ token: 'x'.repeat(43) }),
    approve: vi.fn().mockResolvedValue({ status: 'released' }),
    issue: vi.fn().mockResolvedValue({ status: 'issued' }),
    retrieve: vi.fn().mockResolvedValue(receipt),
  };
  return { deps, app: ordinaryPayrollAdjustmentWeb(deps) };
}
function password() {
  const data = new FormData();
  data.set('password', 'synthetic-only-password');
  return data;
}
async function receivePin(app: ReturnType<typeof ordinaryPayrollAdjustmentWeb>) {
  const x = await app.read(ids.caseId);
  if (!('pin' in x) || !x.pin) throw new Error('Expected test admission');
  return x.pin;
}

describe('ordinary payroll adjustment non-payment boundary', () => {
  it('does not open a session when the verification switch is off', async () => {
    const { deps, app } = fixture();
    deps.permitted.mockReturnValue(false);
    expect(await app.read(ids.caseId)).toEqual({ view: { status: 'denied' } });
    expect(deps.workspace).not.toHaveBeenCalled();
  });
  it('withholds the exact review IDs, keeping only the legitimate amounts', async () => {
    const { app } = fixture({ ...state, approval });
    const x = await app.read(ids.caseId);
    expect(x.view).toMatchObject({ status: 'ready', approval: { grossYenDifference: 1600, workedSecondsDifference: 3600 } });
    expect(x.view).not.toHaveProperty('approval.proofActionId');
    expect(x.view).not.toHaveProperty('approval.reviewId');
  });
  it('holds unknown evidence rather than invent a zero amount', async () => {
    const { app } = fixture({ status: 'held' });
    expect(await app.read(ids.caseId)).toEqual({ view: { status: 'held' } });
  });
  it.each([0, -1600])('pins and exposes signed difference %s for the authorized approver only', async amount => {
    const { app } = fixture({ ...state, approval: { ...approval, grossYenDifference: amount } });
    expect((await app.read(ids.caseId)).view).toMatchObject({ approval: { grossYenDifference: amount } });
  });
  it('rejects stale scope after a refresh', async () => {
    const { deps, app } = fixture({ ...state, approval });
    const pin = await receivePin(app);
    deps.workspace.mockResolvedValue({ ...workspace, sessionId: 'another-session' });
    expect(await app.dispatch(pin, 'approve', ids.request, password())).toEqual({ status: 'held' });
    expect(deps.proof).not.toHaveBeenCalled();
  });
  it('requires separate reauthentication for the adjustment release', async () => {
    const { deps, app } = fixture({ ...state, approval });
    const pin = await receivePin(app);
    expect(await app.dispatch(pin, 'approve', ids.request, password())).toEqual({ status: 'released' });
    expect(deps.proof).toHaveBeenCalledWith('synthetic-only-password', {
      organizationId: ids.org, decisionId: ids.proof, reviewId: ids.review,
    });
    expect(deps.approve).toHaveBeenCalledOnce();
    expect(deps.issue).not.toHaveBeenCalled();
  });
  it('blocks stale amount and proof after native reauthentication', async () => {
    const { deps, app } = fixture({ ...state, approval });
    const pin = await receivePin(app);
    deps.proof.mockImplementation(async () => {
      deps.read.mockResolvedValue({ ...state, approval: { ...approval, grossYenDifference: 3200 } });
      return { token: 'x'.repeat(43) };
    });
    expect(await app.dispatch(pin, 'approve', ids.request, password())).toEqual({ status: 'held' });
    expect(deps.approve).not.toHaveBeenCalled();
  });
  it('does not treat export permission as retrieval permission', async () => {
    const { deps, app } = fixture({ ...state, canIssue: true });
    const pin = await receivePin(app);
    expect(await app.dispatch(pin, 'issue', ids.request, new FormData())).toEqual({ status: 'issued' });
    expect(await app.dispatch(pin, 'retrieve', ids.request, new FormData())).toEqual({ status: 'denied' });
    expect(deps.retrieve).not.toHaveBeenCalled();
  });
  it.each([[3600, 1600], [-3600, -1600], [0, 0]])('renders a separate non-payment document for %s seconds / %s yen', async (seconds, yen) => {
    const { deps, app } = fixture({ ...state, downloadableIssuanceId: ids.issuance });
    deps.retrieve.mockResolvedValue({ ...receipt, workedSecondsDifference: seconds, grossYenDifference: yen });
    const pin = await receivePin(app);
    expect(await app.dispatch(pin, 'retrieve', ids.request, new FormData())).toEqual({
      status: 'download',
      csv: 'document_kind,prior_record_id,revised_record_id,worked_seconds_difference,gross_yen_difference\r\n'
        + ['ordinary-payroll-adjustment-nonpayment-v1', ids.old, ids.revised, seconds, yen].join(',') + '\r\n',
    });
  });
  it.each([
    { templateRevision: 'ordinary-payroll-seconds-v1' },
    { issuanceId: id(10) },
    { revisedRecordId: ids.old },
    { grossYenDifference: 1.5 },
  ])('refuses a malformed or different receipt %o', async invalid => {
    const { deps, app } = fixture({ ...state, downloadableIssuanceId: ids.issuance });
    deps.retrieve.mockResolvedValue({ ...receipt, ...invalid });
    const pin = await receivePin(app);
    expect(await app.dispatch(pin, 'retrieve', ids.request, new FormData())).toEqual({ status: 'unknown' });
  });
  it('withholds file content if permission disappears after receipt', async () => {
    const { deps, app } = fixture({ ...state, downloadableIssuanceId: ids.issuance });
    deps.retrieve.mockImplementation(async () => {
      deps.read.mockResolvedValue({ status: 'denied' });
      return receipt;
    });
    const pin = await receivePin(app);
    expect(await app.dispatch(pin, 'retrieve', ids.request, new FormData())).toEqual({ status: 'unknown' });
    expect(deps.retrieve).toHaveBeenCalledOnce();
  });
});
