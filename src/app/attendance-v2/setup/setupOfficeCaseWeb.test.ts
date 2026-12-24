import { describe, expect, it, vi } from 'vitest';
import { readOfficeSetupCasePage, registerOfficeSetupCaseForm } from './setupOfficeCaseWeb';

vi.mock('server-only', () => ({}));

const caseId = '60000000-0000-4000-8000-000000000001';
const reviewId = '60000000-0000-4000-8000-000000000002';
const scope = {
  actorId: '60000000-0000-4000-8000-000000000003',
  organizationId: '60000000-0000-4000-8000-000000000004',
  sessionId: '60000000-0000-4000-8000-000000000005',
};
const candidate = {
  status: 'ready', stage: 'register', action: 'initial', caseId, reviewId,
  employerLabel: '合成雇用主', officeLabel: '合成事業所', recipientLabel: '合成対象',
  validFrom: '2027-01-01', validUntil: '2027-04-01', expiresAt: '2026-12-31T15:00:00Z', canReauthenticateWithPassword: true,
};
const pin = { ...scope, caseId, reviewId };
const ports = () => ({
  permitted: vi.fn(() => true),
  browserScope: vi.fn<() => Promise<unknown>>(async () => scope),
  readCase: vi.fn<(_: unknown) => Promise<unknown>>(async () => candidate),
  registerCase: vi.fn<(_: unknown) => Promise<unknown>>(async () => ({ status: 'registered', decisionId: reviewId })),
});
function form() {
  const data = new FormData();
  data.set('confirm', 'register-setup-case');
  data.set('password', 'example');
  return data;
}

describe('initial office registration via the exact independently reviewed case', () => {
  it('does not query a setup case when OFF or after an operator session changes', async () => {
    const f = ports();
    f.permitted.mockReturnValueOnce(false);
    expect(await readOfficeSetupCasePage(caseId, f)).toEqual({ state: 'denied' });
    f.browserScope.mockResolvedValueOnce({ ...scope, sessionId: caseId });
    expect(await registerOfficeSetupCaseForm(pin, form(), f)).toBe('denied');
    expect(f.readCase).not.toHaveBeenCalled();
    expect(f.registerCase).not.toHaveBeenCalled();
  });

  it('only allows this approved registration preview, and hides the source evidence and identifiers', async () => {
    const f = ports();
    const page = await readOfficeSetupCasePage(caseId, f);
    expect(page).toMatchObject({ state: 'ready', canRegister: true, pin });
    if (page.state !== 'ready') throw new Error('synthetic ready expected');
    for (const entry of [caseId, reviewId, 'synthetic-private-evidence', scope.sessionId]) {
      expect(JSON.stringify(page.view)).not.toContain(entry);
    }
  });

  it.each([{ stage: 'review' }, { action: 'recover' }, { reviewId: caseId }, { canReauthenticateWithPassword: false }])(
    'does not register an independent review, a recovery, an old review or an unsupported password method', async changed => {
      const f = ports();
      f.readCase.mockResolvedValueOnce({ ...candidate, ...changed });
      expect(await registerOfficeSetupCaseForm(pin, form(), f)).toBe('denied');
      expect(f.registerCase).not.toHaveBeenCalled();
    },
  );

  it('does not send the employer evidence or forge an independent review proof from the browser', async () => {
    const f = ports();
    const fields = form();
    fields.set('independentBasisId', 'synthetic-private-evidence');
    expect(await registerOfficeSetupCaseForm(pin, fields, f)).toBe('forwarded');
    expect(f.registerCase).toHaveBeenCalledExactlyOnceWith({ organizationId: scope.organizationId, caseId, reviewId, password: 'example' });
  });

  it('recognizes an already registered authorized case without resending or exposing the next decision ID', async () => {
    const f = ports();
    f.readCase.mockResolvedValue({ status: 'registered', decisionId: reviewId });
    expect(await readOfficeSetupCasePage(caseId, f)).toEqual({ state: 'forwarded' });
    expect(await registerOfficeSetupCaseForm(pin, form(), f)).toBe('forwarded');
    expect(f.registerCase).not.toHaveBeenCalled();
  });
});
