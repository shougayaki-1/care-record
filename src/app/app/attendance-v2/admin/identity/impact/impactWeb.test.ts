import { describe, expect, it, vi } from 'vitest';
import { readImpact, referImpact } from './impactWeb';

vi.mock('server-only', () => ({}));
const id = (v: number) => '50900000-0000-4000-8000-00000000000' + v;
const workspace = { organizationId: id(1), actorId: id(2), sessionId: id(3) };
const event = {
  from: '2028-05-01', until: '2028-06-01', actedOn: '2028-06-07', subject: true,
  operator: false, kind: 'verification', stage: 'retrieve', decision: 'hold-disclosure',
};
const ticket = {
  caseId: id(4), reviewId: id(5), from: '2028-05-31', until: '2028-06-02',
  canConfirm: true, pin: 'a'.repeat(64), items: [
    event, { ...event, kind: 'manual', stage: 'approved', decision: 'request-reapproval' },
    { ...event, kind: 'authority', stage: 'grant', decision: 'recheck-access' },
  ],
};
function make() {
  return {
    permitted: vi.fn(() => true),
    readWorkspace: vi.fn().mockResolvedValue(workspace),
    readCase: vi.fn().mockResolvedValue(ticket),
    proof: vi.fn().mockResolvedValue('x'.repeat(43)),
    refer: vi.fn().mockResolvedValue('referred'),
  };
}
function form() {
  const data = new FormData();
  data.set('intent', 'refer-impact');
  data.set('password', 'synthetic');
  return data;
}

describe('identity impact review', () => {
  it('binds decisions, signer, case and workspace through the proof step', async () => {
    const ports = make();
    const initial = await readImpact(ports, ticket.caseId);
    expect(initial?.ticket.items).toHaveLength(3);
    expect(await referImpact(ports, initial!.binding, 'idle', form())).toBe('referred');
    expect(ports.proof).toHaveBeenCalledWith('synthetic', { organizationId: id(1), decisionId: id(4), reviewId: id(5) });
    expect(ports.refer).toHaveBeenCalledWith({ organizationId: id(1), caseId: id(4), reviewId: id(5), pin: ticket.pin }, 'x'.repeat(43));
    expect(await referImpact(ports, initial!.binding, 'referred', form())).toBe('referred');
    expect(ports.refer).toHaveBeenCalledTimes(1);
  });

  it.each([
    null, { ...ticket, caseId: id(6) }, { ...ticket, privateEvents: [] }, { ...ticket, reviewId: id(4) },
    { ...ticket, items: [{ ...event, amount: 1200 }] }, { ...ticket, items: [{ ...event, decision: 'request-reapproval' }] },
    { ...ticket, items: [{ ...event, subject: false }] }, { ...ticket, items: [{ ...event, until: ticket.from }] },
  ])('rejects an unrelated, inconsistent or overbroad projection %#', async result => {
    const ports = make();
    ports.readCase.mockResolvedValue(result);
    expect(await readImpact(ports, ticket.caseId)).toBeNull();
  });

  it.each(['workspace', 'session', 'pin', 'new-item', 'method', 'runtime'])('holds if %s changes during authentication', async change => {
    const ports = make();
    const initial = await readImpact(ports, id(4));
    ports.proof.mockImplementationOnce(async () => {
      if (change === 'workspace') ports.readWorkspace.mockResolvedValue({ ...workspace, organizationId: id(6) });
      if (change === 'session') ports.readWorkspace.mockResolvedValue({ ...workspace, sessionId: id(7) });
      if (change === 'pin') ports.readCase.mockResolvedValue({ ...ticket, pin: 'b'.repeat(64) });
      if (change === 'new-item') ports.readCase.mockResolvedValue({ ...ticket, items: [event] });
      if (change === 'method') ports.readCase.mockResolvedValue({ ...ticket, canConfirm: false });
      if (change === 'runtime') ports.permitted.mockReturnValue(false);
      return 'x'.repeat(43);
    });
    expect(await referImpact(ports, initial!.binding, 'idle', form())).toBe('held');
    expect(ports.refer).not.toHaveBeenCalled();
  });

  it('keeps the entry point dark while switched off', async () => {
    const ports = make();
    ports.permitted.mockReturnValue(false);
    expect(await readImpact(ports, id(4))).toBeNull();
    expect(ports.readWorkspace).not.toHaveBeenCalled();
    expect(ports.readCase).not.toHaveBeenCalled();
  });
  it('does not resubmit when the response is lost', async () => {
    const ports = make();
    ports.refer.mockRejectedValueOnce(new Error('lost response'));
    const initial = await readImpact(ports, ticket.caseId);
    expect(await referImpact(ports, initial!.binding, 'idle', form())).toBe('unknown');
    expect(await referImpact(ports, initial!.binding, 'unknown', form())).toBe('unknown');
    expect(ports.refer).toHaveBeenCalledTimes(1);
  });
});
