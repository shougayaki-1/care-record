import { describe, expect, it, vi } from 'vitest';
import { confirmInitialResponsibleForm, confirmSetupModeForm, prepareInitialResponsiblePage, prepareSetupModeDecisionPage } from './setupAuthorizedDecisionWeb';

vi.mock('server-only', () => ({}));

const decisionId = '50000000-0000-4000-8000-000000000001';
const reviewId = '50000000-0000-4000-8000-000000000002';
const scope = {
  actorId: '50000000-0000-4000-8000-000000000003',
  organizationId: '50000000-0000-4000-8000-000000000004',
  sessionId: '50000000-0000-4000-8000-000000000005',
};
const base = { decisionId, reviewId, reviewExpiresAt: '2027-04-01T00:00:00Z', canReauthenticateWithPassword: true };
const mode = { ...base, action: 'start', organizationLabel: '合成の事業所', expectedModeVersion: 3 };
const responsible = {
  ...base, action: 'initial', permission: null, employerLabel: '合成雇用主', officeLabel: '合成事業所', recipientLabel: '合成担当者',
  scopeFrom: '2027-02-01', scopeUntil: '2027-03-01', validFrom: '2027-02-01', validUntil: '2027-03-01',
};
const modePin = { ...scope, decisionId, reviewId, action: 'start' as const, expectedModeVersion: 3 };
const responsiblePin = { ...scope, decisionId, reviewId };

function fixture(review: typeof mode | typeof responsible = mode) {
  return {
    permitted: vi.fn(() => true),
    browserScope: vi.fn<() => Promise<unknown>>(async () => scope),
    readDecision: vi.fn<(_: unknown) => Promise<unknown>>(async () => ({ status: 'ready', review })),
    confirmDecision: vi.fn<(_: unknown) => Promise<unknown>>(async () => ({ status: 'applied', modeVersion: 4 })),
  };
}

function form(intent: string) {
  const data = new FormData();
  data.set('confirm', intent);
  data.set('password', 'example');
  return data;
}

describe('explicit setup browser workflow guard', () => {
  it('does not resolve case data when OFF or without an active browser session', async () => {
    const f = fixture();
    f.permitted.mockReturnValueOnce(false);
    expect(await prepareSetupModeDecisionPage(decisionId, f)).toEqual({ state: 'denied' });
    expect(f.browserScope).not.toHaveBeenCalled();
    f.browserScope.mockResolvedValueOnce({ ...scope, sessionId: null });
    expect(await prepareSetupModeDecisionPage(decisionId, f)).toEqual({ state: 'denied' });
    expect(f.readDecision).not.toHaveBeenCalled();
  });

  it('never reads or renders a stale scoped approval after switching session or organization', async () => {
    const f = fixture();
    f.browserScope.mockResolvedValueOnce({ ...scope, sessionId: decisionId });
    expect(await confirmSetupModeForm(modePin, form('start-setup-only'), f)).toBe('denied');
    expect(f.readDecision).not.toHaveBeenCalled();
    f.browserScope.mockResolvedValueOnce(scope).mockResolvedValueOnce({ ...scope, organizationId: decisionId });
    expect(await prepareSetupModeDecisionPage(decisionId, f)).toEqual({ state: 'denied' });
    expect(f.confirmDecision).not.toHaveBeenCalled();
  });

  it('keeps the selected review, actor, session and mode version off the projected mode view', async () => {
    const f = fixture();
    const view = await prepareSetupModeDecisionPage(decisionId, f);
    expect(view).toMatchObject({ state: 'ready', pin: modePin, canConfirm: true });
    expect(f.readDecision).toHaveBeenCalledExactlyOnceWith({ organizationId: scope.organizationId, decisionId });
    if (view.state !== 'ready') throw new Error('synthetic ready expected');
    expect(view.view).toStrictEqual({ action: 'start', organizationLabel: mode.organizationLabel, reviewExpiresAt: base.reviewExpiresAt });
  });

  it.each([{ action: 'formal' }, { decisionId: reviewId }, { expectedModeVersion: 0 }])(
    'does not project a different or malformed mode review', async tamper => {
      const f = fixture();
      f.readDecision.mockResolvedValueOnce({ status: 'ready', review: { ...mode, ...tamper } });
      expect(await prepareSetupModeDecisionPage(decisionId, f)).toEqual({ state: 'denied' });
    },
  );

  it.each([{ expectedModeVersion: 4 }, { reviewId: decisionId }, { action: 'finish' }, { canReauthenticateWithPassword: false }])(
    'does not dispatch the old transition after its proof or mode changes', async changed => {
      const f = fixture();
      f.readDecision.mockResolvedValueOnce({ status: 'ready', review: { ...mode, ...changed } });
      expect(await confirmSetupModeForm(modePin, form('start-setup-only'), f)).toBe('denied');
      expect(f.confirmDecision).not.toHaveBeenCalled();
    },
  );

  it('confirms the pinned mode instruction alone, never browser supplied scope data', async () => {
    const f = fixture();
    const data = form('start-setup-only');
    data.set('expectedModeVersion', '928');
    data.set('reviewId', decisionId);
    expect(await confirmSetupModeForm(modePin, data, f)).toBe('started');
    expect(f.confirmDecision).toHaveBeenCalledExactlyOnceWith({
      organizationId: scope.organizationId, decisionId, reviewId, password: 'example',
    });
  });

  it('holds after a possible write if no new epoch is returned or the old epoch is replayed', async () => {
    const f = fixture();
    f.confirmDecision.mockResolvedValueOnce({ status: 'applied', modeVersion: 3 });
    expect(await confirmSetupModeForm(modePin, form('start-setup-only'), f)).toBe('unknown');
    f.confirmDecision.mockReset();
    f.confirmDecision.mockRejectedValueOnce(new Error('synthetic lost response'));
    expect(await confirmSetupModeForm(modePin, form('start-setup-only'), f)).toBe('unknown');
    expect(f.confirmDecision).toHaveBeenCalledTimes(1);
  });

  it('shows only fixed first responsibility in the independent setup route, not transfer, recovery or a business grant', async () => {
    const f = fixture(responsible);
    const found = await prepareInitialResponsiblePage(decisionId, f);
    expect(found).toMatchObject({
      state: 'ready', canConfirm: true,
      view: { kind: 'responsible', stage: 'designate', subjectLabel: responsible.recipientLabel },
    });
    for (const review of [
      { ...responsible, action: 'recover' },
      { ...responsible, action: 'delegate' },
      { ...responsible, action: 'issue', permission: 'read-office-settings' },
    ]) {
      f.readDecision.mockResolvedValueOnce({ status: 'ready', review });
      expect(await prepareInitialResponsiblePage(decisionId, f)).toEqual({ state: 'denied' });
    }
  });

  it('dispatches a current initial designation only via the separate setup port and requires exact scoped password entry', async () => {
    const f = fixture(responsible);
    f.confirmDecision.mockResolvedValueOnce({ status: 'applied' });
    expect(await confirmInitialResponsibleForm(responsiblePin, form('register-setup-case'), f)).toBe('denied');
    expect(f.confirmDecision).not.toHaveBeenCalled();
    expect(await confirmInitialResponsibleForm(responsiblePin, form('designate-initial-responsible'), f)).toBe('designated');
    expect(f.confirmDecision).toHaveBeenCalledTimes(1);
  });
});
