import { describe, expect, it, vi } from 'vitest';
import { confirmStage, prepareCase, readStage, readStageReceipt, readWorkspacePin } from './additionalIdentityWeb';

vi.mock('server-only', () => ({}));

const id = (n: number) => `ffff4242-4242-4242-8242-${String(n).padStart(12, '0')}`;
const w = { organizationId: id(1), actorId: id(2), sessionId: id(3) };
const caseId = id(4);
const actionId = id(5);
const proof = 't'.repeat(43);
const ticket = {
  caseId, stage: 'sign', organizationId: w.organizationId, actorId: w.actorId, actionId,
  state: 'ready', operation: 'register', modeVersion: 17, legacyStaffDisplay: '合成職員',
  effectiveFrom: '2099-01-01', effectiveUntil: '2099-01-31', expiresAt: '2099-01-01T12:30:01.792145+00:00',
};
const form = (kind: 'prepare' | 'confirm', version = '321') => {
  const data = new FormData();
  if (kind === 'prepare') {
    data.set('intent', 'prepare-case'); data.set('sourceId', id(11)); data.set('sourceVersion', version);
  } else {
    data.set('intent', 'confirm-case'); data.set('password', '合成専用');
  }
  return data;
};
const make = (reply: unknown = ticket) => ({
  permitted: vi.fn(() => true),
  readWorkspace: vi.fn(async () => w),
  readCase: vi.fn(async (): Promise<unknown> => reply),
  canReauthenticate: vi.fn(async () => true),
  issueProof: vi.fn(async () => proof),
  confirmCase: vi.fn(async (): Promise<unknown> => true),
  prepareCase: vi.fn(async (): Promise<unknown> => ({
    caseId, signDecisionId: actionId, reviewDecisionId: id(6), modeVersion: 17, operation: 'register',
  })),
});
async function requiredPin(p: ReturnType<typeof make>, stage: 'sign' | 'review' = 'sign') {
  const view = await readStage({ caseId, stage }, p);
  if (!view) throw new Error('synthetic fixture unavailable');
  return view.pin;
}

describe('additional identity fixed role Web', () => {
  it('OFF starts no reads; the authorized view has only presentation fields', async () => {
    const p = make();
    p.permitted.mockReturnValueOnce(false);
    expect(await readStage({ caseId, stage: 'sign' }, p)).toBeNull();
    expect(p.readWorkspace).not.toHaveBeenCalled();
    expect((await readStage({ caseId, stage: 'sign' }, p))?.view).toEqual({
      stage: 'sign', state: 'ready', operation: 'register', legacyStaffDisplay: '合成職員',
      effectiveFrom: '2099-01-01', effectiveUntil: '2099-01-31',
    });
  });

  it.each([
    { actorId: id(12) }, { organizationId: id(12) }, { caseId: id(12) }, { stage: 'review' },
    { actionId: caseId }, { effectiveUntil: ticket.effectiveFrom },
    { expiresAt: '2022-01-01T00:00:00+00:00' }, { modeVersion: 0 },
    { legacyStaffDisplay: '表示\u202e' }, { sourceFingerprint: 'not-for-browser' },
  ])('denies an untrusted case projection: %j', async (override) => {
    const p = make({ ...ticket, ...override });
    expect(await readStage({ caseId, stage: 'sign' }, p)).toBeNull();
    expect(p.canReauthenticate).not.toHaveBeenCalled();
  });

  it('checks same ticket after the reauth and workspace awaits before exposing anything, even in the same session', async () => {
    const p = make();
    p.canReauthenticate.mockImplementationOnce(async () => { p.readCase.mockResolvedValueOnce(null); return true; });
    expect(await readStage({ caseId, stage: 'sign' }, p)).toBeNull();
    expect(p.readCase).toHaveBeenCalledTimes(2);
    expect(p.issueProof).not.toHaveBeenCalled();
    expect(p.confirmCase).not.toHaveBeenCalled();
  });

  it('confirmed and passwordless tickets are read-only', async () => {
    const confirmed = make({ ...ticket, state: 'confirmed', stage: 'review', operation: 'reuse' });
    expect((await readStage({ caseId, stage: 'review' }, confirmed))?.canConfirm).toBe(false);
    expect(confirmed.canReauthenticate).not.toHaveBeenCalled();
    const p = make();
    p.canReauthenticate.mockResolvedValue(false);
    expect(await confirmStage(await requiredPin(p), 'idle', form('confirm'), p)).toBe('unavailable');
    expect(p.issueProof).not.toHaveBeenCalled();
  });

  it('binds proof to the role action, not the browser fields or final operator case ID', async () => {
    const p = make({ ...ticket, stage: 'review' });
    const pin = await requiredPin(p, 'review');
    const d = form('confirm'); d.set('organizationId', id(12)); d.set('actionId', id(12));
    expect(await confirmStage(pin, 'idle', d, p)).toBe('confirmed');
    expect(p.issueProof).toHaveBeenCalledExactlyOnceWith('合成専用', {
      organizationId: w.organizationId, decisionId: actionId, modeVersion: 17,
    });
    expect(p.confirmCase).toHaveBeenCalledExactlyOnceWith({
      organizationId: w.organizationId, caseId, stage: 'review', expectedModeVersion: 17, reauthToken: proof,
    });
  });

  it('refuses duplicate inputs and invalid proof before dispatch', async () => {
    const p = make();
    const pin = await requiredPin(p);
    const d = form('confirm'); d.append('password', '別の合成値');
    expect(await confirmStage(pin, 'idle', d, p)).toBe('unavailable');
    expect(p.issueProof).not.toHaveBeenCalled();
    p.issueProof.mockResolvedValueOnce('invalid');
    expect(await confirmStage(pin, 'idle', form('confirm'), p)).toBe('unavailable');
    expect(p.confirmCase).not.toHaveBeenCalled();
  });

  it('refuses a changed session, later mode revision and run stop before dispatch', async () => {
    const p = make();
    const pin = await requiredPin(p);
    p.readWorkspace.mockResolvedValueOnce({ ...w, sessionId: id(10) });
    expect(await confirmStage(pin, 'idle', form('confirm'), p)).toBe('unavailable');
    expect(p.issueProof).not.toHaveBeenCalled();
    p.readCase.mockResolvedValueOnce(ticket).mockResolvedValueOnce(ticket).mockResolvedValueOnce({ ...ticket, modeVersion: 18 });
    expect(await confirmStage(pin, 'idle', form('confirm'), p)).toBe('unavailable');
    expect(p.issueProof).toHaveBeenCalledOnce();
    p.issueProof.mockImplementationOnce(async () => { p.permitted.mockReturnValue(false); return proof; });
    expect(await confirmStage(pin, 'idle', form('confirm'), p)).toBe('unavailable');
    expect(p.confirmCase).not.toHaveBeenCalled();
  });

  it('uncertain transport does not resend or reveal confirmation to a replaced session', async () => {
    const p = make(); const pin = await requiredPin(p);
    p.confirmCase.mockRejectedValueOnce(new Error('synthetic transport'));
    const result = await confirmStage(pin, 'idle', form('confirm'), p);
    expect(result).toBe('unknown');
    expect(await confirmStage(pin, result, form('confirm'), p)).toBe('unknown');
    expect(p.confirmCase).toHaveBeenCalledOnce();
    p.confirmCase.mockImplementationOnce(async () => {
      p.readWorkspace.mockResolvedValueOnce({ ...w, sessionId: id(10) });
      return true;
    });
    expect(await confirmStage(pin, 'idle', form('confirm'), p)).toBe('unknown');
  });
});

describe('additional identity protected-source preparation', () => {
  it('uses only the protected source pair and current workspace, returns only case ID, never replays', async () => {
    const p = make();
    const pin = await readWorkspacePin(p) ?? '';
    const d = form('prepare'); d.set('targetActorId', id(17)); d.set('organizationId', id(17));
    const result = await prepareCase(pin, { state: 'idle' }, d, p);
    expect(result).toEqual({ state: 'prepared', caseId });
    expect(p.prepareCase).toHaveBeenCalledExactlyOnceWith({ organizationId: w.organizationId, sourceId: id(11), sourceVersion: 321 });
    expect(await prepareCase(pin, result, d, p)).toEqual({ state: 'unavailable' });
    expect(p.prepareCase).toHaveBeenCalledOnce();
  });

  it.each(['0', '0009', '+4', '9007199254740992', '2.1', '2e3', '1 000'])('rejects invalid source version %s', async sourceVersion => {
    const p = make();
    expect(await prepareCase(await readWorkspacePin(p) ?? '', { state: 'idle' }, form('prepare', sourceVersion), p))
      .toEqual({ state: 'unavailable' });
    expect(p.prepareCase).not.toHaveBeenCalled();
  });

  it('rejects a stale or stopped workspace before dispatch, and unknown post-dispatch outcomes have no link', async () => {
    const p = make(); p.permitted.mockReturnValueOnce(false);
    expect(await readWorkspacePin(p)).toBeNull();
    expect(p.readWorkspace).not.toHaveBeenCalled();
    const pin = await readWorkspacePin(p) ?? '';
    p.readWorkspace.mockResolvedValueOnce({ ...w, sessionId: id(10) });
    expect(await prepareCase(pin, { state: 'idle' }, form('prepare'), p)).toEqual({ state: 'unavailable' });
    expect(p.prepareCase).not.toHaveBeenCalled();
    p.prepareCase.mockImplementationOnce(async () => { p.permitted.mockReturnValue(false); return undefined; });
    expect(await prepareCase(pin, { state: 'idle' }, form('prepare'), p)).toEqual({ state: 'unknown' });
  });

  it('ignores malformed or wrong-session receipts', async () => {
    const p = make(); const pin = await readWorkspacePin(p) ?? '';
    p.prepareCase.mockResolvedValueOnce({ caseId, signDecisionId: caseId, reviewDecisionId: id(6), modeVersion: 17, operation: 'register' });
    expect(await prepareCase(pin, { state: 'idle' }, form('prepare'), p)).toEqual({ state: 'unknown' });
    p.readWorkspace.mockResolvedValueOnce(w).mockResolvedValueOnce({ ...w, actorId: id(17) });
    expect(await prepareCase(pin, { state: 'idle' }, form('prepare'), p)).toEqual({ state: 'unknown' });
  });
});

describe('exact additional identity stage receipt', () => {
  it.each(['sign', 'review'] as const)('recognizes only the same recorded %s without proof or dispatch', async stage => {
    const p = make({ ...ticket, stage });
    const pin = await requiredPin(p, stage);
    p.canReauthenticate.mockClear();
    expect(await readStageReceipt(pin, p)).toBe('unverified');
    p.readCase.mockResolvedValue({ ...ticket, stage, state: 'confirmed' });
    expect(await readStageReceipt(pin, p)).toBe('recorded');
    expect(p.canReauthenticate).not.toHaveBeenCalled();
    expect(p.issueProof).not.toHaveBeenCalled();
    expect(p.confirmCase).not.toHaveBeenCalled();
  });

  it.each([{ expiresAt: '2000-01-01T00:00:00Z' }, { modeVersion: 18 }, { actionId: id(7) }, { stage: 'review' }, { caseId: id(8) },
    { legacyStaffDisplay: '別の合成職員' }, { effectiveUntil: '2099-02-01' }, { operation: 'reuse' }])(
    'does not attribute a different ticket to the earlier attempt %j', async change => {
      const p = make();
      const pin = await requiredPin(p);
      p.readCase.mockResolvedValue({ ...ticket, ...change, state: 'confirmed' });
      expect(await readStageReceipt(pin, p)).toBe('unverified');
    });

  it.each(['organizationId', 'actorId', 'sessionId'] as const)('stops after an intervening %s change', async key => {
    const p = make();
    const pin = await requiredPin(p);
    p.readCase.mockClear().mockResolvedValue({ ...ticket, state: 'confirmed' });
    p.readWorkspace.mockResolvedValueOnce(w).mockResolvedValueOnce({ ...w, [key]: id(7) });
    expect(await readStageReceipt(pin, p)).toBe('unverified');
    expect(p.readCase).toHaveBeenCalledTimes(1);
  });

  it.each(['session', 'expiry', 'off'])('rechecks %s after the last case read', async change => {
    const p = make();
    const pin = await requiredPin(p);
    const confirmed = { ...ticket, state: 'confirmed' };
    p.readCase.mockClear().mockResolvedValueOnce(confirmed).mockImplementationOnce(async () => {
      if (change === 'session') p.readWorkspace.mockResolvedValue({ ...w, sessionId: id(7) });
      else p.readWorkspace.mockImplementationOnce(async () => {
        if (change === 'off') p.permitted.mockReturnValue(false);
        else vi.spyOn(Date, 'now').mockReturnValue(Date.parse(ticket.expiresAt));
        return w;
      });
      return confirmed;
    });
    try {
      expect(await readStageReceipt(pin, p)).toBe('unverified');
      expect(p.readCase).toHaveBeenCalledTimes(2);
      expect(p.confirmCase).not.toHaveBeenCalled();
    } finally { vi.restoreAllMocks(); }
  });

  it('does not infer success after an interrupted final read', async () => {
    const p = make();
    const pin = await requiredPin(p);
    p.readCase.mockResolvedValueOnce({ ...ticket, state: 'confirmed' }).mockRejectedValueOnce(new Error('interrupted'));
    expect(await readStageReceipt(pin, p)).toBe('unverified');
    expect(p.confirmCase).not.toHaveBeenCalled();
  });

  it('requires the original session and two consistent authorized reads', async () => {
    const p = make();
    const pin = await requiredPin(p);
    p.readCase.mockClear();
    p.readWorkspace.mockResolvedValueOnce({ ...w, sessionId: id(7) });
    expect(await readStageReceipt(pin, p)).toBe('unverified');
    expect(p.readCase).not.toHaveBeenCalled();
    p.readCase.mockResolvedValueOnce({ ...ticket, state: 'confirmed' }).mockResolvedValueOnce(null);
    expect(await readStageReceipt(pin, p)).toBe('unverified');
    expect(p.readCase).toHaveBeenCalledTimes(2);
    p.permitted.mockReturnValue(false);
    expect(await readStageReceipt(pin, p)).toBe('unverified');
    expect(p.readCase).toHaveBeenCalledTimes(2);
  });
});
