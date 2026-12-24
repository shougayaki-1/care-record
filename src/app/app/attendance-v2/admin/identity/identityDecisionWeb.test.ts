import { describe, expect, it, vi } from 'vitest';
import { applyIdentityDecisionForm, readIdentityDecisionPage } from './identityDecisionWeb';

vi.mock('server-only', () => ({}));

const decisionId = '10000000-0000-4000-8000-000000000001';
const current = {
  actorId: '10000000-0000-4000-8000-000000000002',
  organizationId: '10000000-0000-4000-8000-000000000003',
};
const read = { state: 'ready', operation: 'register', effectiveFrom: '2027-01-01',
  effectiveUntil: null, legacyStaffDisplay: '合成の職員', modeVersion: 3, canReauthenticateWithPassword: true };
const syntheticProof = 'a'.repeat(43);

function ports() {
  return {
    permitted: vi.fn(() => true),
    getWorkspace: vi.fn<() => Promise<unknown>>(async () => current),
    readDecision: vi.fn<(_: unknown) => Promise<unknown>>(async () => read),
    reauthenticateDecision: vi.fn<(_: unknown) => Promise<unknown>>(async () => ({ status: 'ready', token: syntheticProof })),
    applyDecision: vi.fn<(_: unknown) => Promise<unknown>>(async () => ({ state: 'applied' })),
  };
}

function form() {
  const fields = new FormData();
  fields.set('confirm', 'apply-identity');
  fields.set('password', 'example');
  return fields;
}

describe('canonical identity operator Web scope (#509)', () => {
  it('does not perform any auth or decision read when OFF or the decision reference is malformed', async () => {
    const p = ports();
    p.permitted.mockReturnValueOnce(false);
    expect(await readIdentityDecisionPage(decisionId, p)).toBeNull();
    expect(await readIdentityDecisionPage('not-a-decision', p)).toBeNull();
    expect(p.getWorkspace).not.toHaveBeenCalled();
    expect(p.readDecision).not.toHaveBeenCalled();
  });

  it('only returns authorized target display information and keeps the decision and policy pin on the server', async () => {
    const p = ports();
    expect(await readIdentityDecisionPage(decisionId, p)).toEqual({
      pin: { ...current, decisionId, modeVersion: 3 },
      decision: { operation: 'register', effectiveFrom: '2027-01-01', effectiveUntil: null, legacyStaffDisplay: '合成の職員' },
      canReauthenticateWithPassword: true,
    });
    expect(p.readDecision).toHaveBeenCalledExactlyOnceWith({ organizationId: current.organizationId, decisionId });
    expect(p.getWorkspace).toHaveBeenCalledTimes(2);
  });

  it.each([
    { state: 'unavailable' }, { ...read, actorId: current.actorId },
    { ...read, effectiveUntil: '2026-12-31' }, { ...read, effectiveFrom: '0000-01-01' },
  ])('treats an unavailable or malformed source as unavailable without exposing fields', async observed => {
    const p = ports();
    p.readDecision.mockResolvedValueOnce(observed);
    expect(await readIdentityDecisionPage(decisionId, p)).toBeNull();
  });

  it('withholds the old decision after an actor/workspace change or an OFF switch during the decision read', async () => {
    const first = ports();
    first.getWorkspace.mockResolvedValueOnce(current).mockResolvedValueOnce({ ...current, organizationId: decisionId });
    expect(await readIdentityDecisionPage(decisionId, first)).toBeNull();
    const second = ports();
    second.readDecision.mockImplementationOnce(async () => { second.permitted.mockReturnValue(false); return read; });
    expect(await readIdentityDecisionPage(decisionId, second)).toBeNull();
    expect(second.getWorkspace).toHaveBeenCalledTimes(1);
  });

  it('fails closed when confirmation is absent/ambiguous, or the authorized mode version changed', async () => {
    const p = ports();
    const page = await readIdentityDecisionPage(decisionId, p);
    expect(page).not.toBeNull();
    const duplicate = form();
    duplicate.append('confirm', 'apply-identity');
    expect(await applyIdentityDecisionForm(page!.pin, new FormData(), p)).toBe('unavailable');
    expect(await applyIdentityDecisionForm(page!.pin, duplicate, p)).toBe('unavailable');
    p.readDecision.mockResolvedValueOnce({ ...read, modeVersion: 7 });
    expect(await applyIdentityDecisionForm(page!.pin, form(), p)).toBe('unavailable');
    p.readDecision.mockResolvedValueOnce({ ...read, canReauthenticateWithPassword: false });
    expect(await applyIdentityDecisionForm(page!.pin, form(), p)).toBe('unavailable');
    expect(p.reauthenticateDecision).not.toHaveBeenCalled();
    expect(p.applyDecision).not.toHaveBeenCalled();
  });

  it('applies the fixed receipt once with exact server scope and mode; never forwards browser-supplied fields', async () => {
    const p = ports();
    const page = await readIdentityDecisionPage(decisionId, p);
    const fields = form();
    fields.set('organizationId', decisionId);
    fields.set('actorId', decisionId);
    fields.set('effectiveFrom', '2028-01-01');
    expect(await applyIdentityDecisionForm(page!.pin, fields, p)).toBe('applied');
    expect(p.reauthenticateDecision).toHaveBeenCalledExactlyOnceWith({
      organizationId: current.organizationId, decisionId, expectedModeVersion: 3, password: 'example',
    });
    expect(p.applyDecision).toHaveBeenCalledExactlyOnceWith({
      organizationId: current.organizationId, decisionId, expectedModeVersion: 3, reauthToken: syntheticProof,
    });
  });

  it('does not send a password for the old decision if the actor changes during the read', async () => {
    const p = ports();
    const page = await readIdentityDecisionPage(decisionId, p);
    p.getWorkspace.mockResolvedValueOnce(current).mockResolvedValueOnce({ ...current, actorId: decisionId });
    expect(await applyIdentityDecisionForm(page!.pin, form(), p)).toBe('unavailable');
    expect(p.reauthenticateDecision).not.toHaveBeenCalled();
    expect(p.applyDecision).not.toHaveBeenCalled();
  });

  it('does not dispatch if the actor changes after reauthentication', async () => {
    const p = ports();
    const page = await readIdentityDecisionPage(decisionId, p);
    p.getWorkspace.mockResolvedValueOnce(current).mockResolvedValueOnce(current)
      .mockResolvedValueOnce({ ...current, actorId: decisionId });
    expect(await applyIdentityDecisionForm(page!.pin, form(), p)).toBe('unavailable');
    expect(p.reauthenticateDecision).toHaveBeenCalledTimes(1);
    expect(p.applyDecision).not.toHaveBeenCalled();
  });

  it.each([{ status: 'denied' }, { status: 'ready', token: '' }, { status: 'ready', token: syntheticProof, scope: 'other' }])(
    'does not dispatch without exact scoped reauthentication', async proof => {
      const p = ports();
      const page = await readIdentityDecisionPage(decisionId, p);
      p.reauthenticateDecision.mockResolvedValueOnce(proof);
      expect(await applyIdentityDecisionForm(page!.pin, form(), p)).toBe('unavailable');
      expect(p.applyDecision).not.toHaveBeenCalled();
    },
  );

  it.each(['transport', 'lost-after-dispatch', 'unexpected-shape'])('never retries an unconfirmed write (%s)', async reason => {
    const p = ports();
    const page = await readIdentityDecisionPage(decisionId, p);
    if (reason === 'transport') p.applyDecision.mockRejectedValueOnce(new Error('synthetic transport error'));
    if (reason === 'lost-after-dispatch') p.applyDecision.mockImplementationOnce(async () => {
      p.permitted.mockReturnValue(false);
      return { state: 'applied' };
    });
    if (reason === 'unexpected-shape') p.applyDecision.mockResolvedValueOnce({ state: 'applied', receipt: 'internal' });
    expect(await applyIdentityDecisionForm(page!.pin, form(), p)).toBe('unknown');
    expect(p.applyDecision).toHaveBeenCalledTimes(1);
  });
});
