import { describe, expect, it, vi } from 'vitest';
import { confirmIdentityOnboardingForm, prepareIdentityOnboardingForm, readIdentityOnboardingDetail, readIdentityOnboardingList } from './identityOnboardingWeb';

vi.mock('server-only', () => ({}));

const intentId = '80000000-0000-4000-8000-000000000001';
const reviewId = '80000000-0000-4000-8000-000000000002';
const sourceId = '80000000-0000-4000-8000-000000000003';
const scope = {
  actorId: '80000000-0000-4000-8000-000000000004',
  organizationId: '80000000-0000-4000-8000-000000000005',
  sessionId: '80000000-0000-4000-8000-000000000006',
};
const caseCode = 'CR-START-01';
const expiresAt = '2027-01-01T00:00:00Z';
const first = { caseCode, expiresAt, state: 'start', sourceId, sourceVersion: 3 };
const review = {
  state: 'ready', purpose: 'review', organizationId: scope.organizationId, caseCode, intentId, reviewId, expiresAt,
  issuerValidUntil: '2027-04-01', operatorEffectiveFrom: '2027-01-01', operatorEffectiveUntil: '2027-04-01',
  reviewerEffectiveFrom: '2027-01-01', reviewerEffectiveUntil: null,
  signerEffectiveFrom: '2027-01-01', signerEffectiveUntil: null,
  canReauthenticateWithPassword: true, employerBasisId: sourceId,
};
const detailRef = { intentId, reviewId };
const startPin = { ...scope, caseCode, sourceId, sourceVersion: 3 };
const detailPin = { ...scope, caseCode, ...detailRef, purpose: 'review' as const };

function makePorts() {
  return {
    permitted: vi.fn(() => true),
    browserScope: vi.fn<() => Promise<unknown>>(async () => scope),
    listCases: vi.fn<(_: unknown) => Promise<unknown>>(async () => ({ state: 'available', cases: [first] })),
    prepareCase: vi.fn<(_: unknown) => Promise<unknown>>(async () => ({ state: 'prepared', ...detailRef })),
    readCase: vi.fn<(_: unknown) => Promise<unknown>>(async () => review),
    reviewCase: vi.fn<(_: unknown) => Promise<unknown>>(async () => ({ state: 'applied' })),
    registerCase: vi.fn<(_: unknown) => Promise<unknown>>(async () => ({ state: 'applied' })),
  };
}
function confirm(intent: string) {
  const data = new FormData();
  data.set('confirm', intent);
  data.set('password', 'example');
  return data;
}

describe('protected nonpersonal identity confirmation-sheet flow', () => {
  it('does not query a list with no valid current setup browser session or unknown purpose', async () => {
    const f = makePorts();
    f.permitted.mockReturnValueOnce(false);
    expect(await readIdentityOnboardingList('register', f)).toBeNull();
    expect(await readIdentityOnboardingList('admin', f)).toBeNull();
    f.browserScope.mockResolvedValueOnce(null);
    expect(await readIdentityOnboardingList('register', f)).toBeNull();
    expect(f.listCases).not.toHaveBeenCalled();
  });

  it('does not project protected source IDs or session information into the confirmation-sheet display', async () => {
    const f = makePorts();
    const item = await readIdentityOnboardingList('register', f);
    expect(item?.cases[0].view).toStrictEqual({ caseCode, expiresAt, state: 'start' });
    expect(item?.cases[0].startPin).toStrictEqual(startPin);
    f.listCases.mockResolvedValueOnce({ state: 'available', cases: [{ ...first, caseCode: 'someone@example.net' }] });
    expect(await readIdentityOnboardingList('register', f)).toBeNull();
  });

  it('only shows links for the permitted stage, not for an unfinished independent review', async () => {
    const f = makePorts();
    f.listCases.mockResolvedValueOnce({ state: 'available', cases: [{ caseCode, expiresAt, state: 'awaiting-review', ...detailRef }] });
    expect((await readIdentityOnboardingList('register', f))?.cases[0].view.href).toBeUndefined();
    f.listCases.mockResolvedValueOnce({ state: 'available', cases: [{ caseCode, expiresAt, state: 'review', ...detailRef }] });
    expect((await readIdentityOnboardingList('review', f))?.cases[0].view.href)
      .toBe(`/attendance-v2/setup/identity/review/${intentId}/${reviewId}`);
    expect(await readIdentityOnboardingList('review', f)).toBeNull();
  });

  it('uses one admitted current exact source selection, not browser-supplied identity or authorizer', async () => {
    const f = makePorts();
    const data = confirm('start-identity-case');
    data.set('sourceId', intentId);
    data.set('employerSignerActorId', reviewId);
    expect(await prepareIdentityOnboardingForm(startPin, data, f)).toBe('prepared');
    expect(f.prepareCase).toHaveBeenCalledExactlyOnceWith({ organizationId: scope.organizationId, sourceId, sourceVersion: 3 });
    f.listCases.mockResolvedValueOnce({ state: 'available', cases: [{ ...first, sourceVersion: 4 }] });
    expect(await prepareIdentityOnboardingForm(startPin, data, f)).toBe('denied');
    expect(f.prepareCase).toHaveBeenCalledTimes(1);
  });

  it('does not read the old case through an unrelated actor or session', async () => {
    const f = makePorts();
    f.browserScope.mockResolvedValueOnce({ ...scope, sessionId: sourceId });
    expect(await confirmIdentityOnboardingForm(detailPin, confirm('confirm-identity-case-review'), f)).toBe('denied');
    expect(f.readCase).not.toHaveBeenCalled();
    expect(f.reviewCase).not.toHaveBeenCalled();
  });

  it('shows the protected code and all three role periods, not evidence or actor IDs', async () => {
    const f = makePorts();
    const item = await readIdentityOnboardingDetail('review', detailRef, f);
    expect(item?.view.caseCode).toBe(caseCode);
    expect(item?.view.periods.map(period => period.role)).toEqual(['registrar','reviewer','signer']);
    expect(JSON.stringify(item?.view)).not.toContain(sourceId);
    expect(JSON.stringify(item?.view)).not.toContain(scope.actorId);
    expect(JSON.stringify(item?.view)).not.toContain(reviewId);
  });

  it('will not treat the registration form as an independent review or forward an evidence UUID', async () => {
    const f = makePorts();
    expect(await confirmIdentityOnboardingForm(detailPin, confirm('register-identity-case'), f)).toBe('denied');
    const data = confirm('confirm-identity-case-review');
    data.set('independentBasisId', sourceId);
    expect(await confirmIdentityOnboardingForm(detailPin, data, f)).toBe('confirmed');
    expect(f.reviewCase).toHaveBeenCalledExactlyOnceWith({ organizationId: scope.organizationId, ...detailRef, password: 'example' });
    expect(f.registerCase).not.toHaveBeenCalled();
  });

  it('holds a post-dispatch unknown without a second provider call', async () => {
    const f = makePorts();
    f.reviewCase.mockRejectedValueOnce(new Error('synthetic lost response'));
    expect(await confirmIdentityOnboardingForm(detailPin, confirm('confirm-identity-case-review'), f)).toBe('unknown');
    expect(f.reviewCase).toHaveBeenCalledTimes(1);
  });
});
