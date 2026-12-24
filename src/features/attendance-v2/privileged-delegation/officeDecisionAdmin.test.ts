import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { attendanceV2OfficeDecisionAdmin } from './officeDecisionAdmin';

const organizationId = '00000000-0000-4000-8000-000000000001';
const decisionId = '00000000-0000-4000-8000-000000000002';
const reviewId = '00000000-0000-4000-8000-000000000003';
const otherId = '00000000-0000-4000-8000-000000000004';
const readInput = { organizationId, decisionId };
const applyInput = { ...readInput, reviewId, reauthToken: 'x'.repeat(43) };
const reauthInput = { ...readInput, reviewId, password: 'synthetic-example' };
const review = {
  decisionId, reviewId, action: 'issue', permission: 'read-office-settings',
  employerLabel: '合成使用者', officeLabel: '合成事業所', recipientLabel: '合成職員',
  scopeFrom: '2026-12-23', scopeUntil: '2026-12-26', validFrom: '2026-12-23', validUntil: '2026-12-26',
  reviewExpiresAt: '2026-12-23T08:35:00+00:00', canReauthenticateWithPassword: true,
};
const ready = { status: 'ready', review };

function fixture() {
  const controlled = { on: true };
  const port = { read: vi.fn().mockResolvedValue(ready), apply: vi.fn().mockResolvedValue({ status: 'applied', reviewId }) };
  const connect = vi.fn().mockResolvedValue(port);
  const checkPassword = vi.fn().mockResolvedValue({ token: 'x'.repeat(43) });
  const flow = attendanceV2OfficeDecisionAdmin({ connect, checkPassword, enabled: () => controlled.on });
  return { flow, port, connect, checkPassword, controlled };
}

describe('#510 fixed office privilege decision', () => {
  it('keeps OFF, invalid selectors and purported caller authority out of the datastore', async () => {
    const { flow, connect, controlled } = fixture();
    expect(await flow.read({ ...readInput, role: 'owner' })).toEqual({ status: 'denied' });
    expect(await flow.confirm({ ...reauthInput, operation: 'payroll-export-formal' })).toEqual({ status: 'denied' });
    expect(await flow.confirm({ ...reauthInput, actorId: otherId })).toEqual({ status: 'denied' });
    controlled.on = false;
    expect(await flow.read(readInput)).toEqual({ status: 'denied' });
    expect(await flow.confirm(reauthInput)).toEqual({ status: 'denied' });
    expect(connect).not.toHaveBeenCalled();
  });

  it('only discloses a complete same-decision office summary from the authenticated datastore', async () => {
    const { flow, port } = fixture();
    expect(await flow.read(readInput)).toEqual(ready);
    expect(port.read).toHaveBeenCalledWith(readInput);
    for (const change of [
      { decisionId: otherId }, { permission: 'payroll-simulate' }, { action: 'initial' },
      { recipientLabel: 'Synthetic\nprivate' }, { validUntil: '2026-02-30' }, { account: otherId },
    ]) {
      port.read.mockResolvedValueOnce({ status: 'ready', review: { ...review, ...change } });
      expect(await flow.read(readInput)).toEqual({ status: 'denied' });
    }
    port.read.mockRejectedValueOnce(new Error('never leak'));
    expect(await flow.read(readInput)).toEqual({ status: 'denied' });
  });

  it('password proof is verified only for the currently authorized review, then reads it again', async () => {
    const { flow, port, checkPassword } = fixture();
    expect(await flow.confirm({ ...reauthInput, reviewId: otherId })).toEqual({ status: 'denied' });
    expect(checkPassword).not.toHaveBeenCalled();
    expect(await flow.confirm(reauthInput)).toEqual({ status: 'applied' });
    expect(checkPassword).toHaveBeenCalledExactlyOnceWith(reauthInput.password, { ...readInput, reviewId });
    expect(port.read).toHaveBeenCalledTimes(3);
    port.read.mockResolvedValueOnce(ready).mockResolvedValueOnce({ status: 'held' });
    expect(await flow.confirm(reauthInput)).toEqual({ status: 'held' });
    expect(port.apply).toHaveBeenCalledExactlyOnceWith(applyInput);
  });

  it('does not dispatch after OFF during client acquisition or reveal read data after OFF during read', async () => {
    const f = fixture();
    f.connect.mockImplementationOnce(async () => { f.controlled.on = false; return f.port; });
    expect(await f.flow.confirm(reauthInput)).toEqual({ status: 'denied' });
    expect(f.port.apply).not.toHaveBeenCalled();
    f.controlled.on = true;
    f.port.read.mockImplementationOnce(async () => { f.controlled.on = false; return ready; });
    expect(await f.flow.read(readInput)).toEqual({ status: 'denied' });
  });

  it('dispatches apply once and never discloses a false denial or success after ambiguous outcomes', async () => {
    const { flow, port, controlled } = fixture();
    expect(await flow.confirm(reauthInput)).toEqual({ status: 'applied' });
    expect(port.apply).toHaveBeenCalledExactlyOnceWith(applyInput);
    port.apply.mockRejectedValueOnce(new Error('response lost'));
    expect(await flow.confirm(reauthInput)).toEqual({ status: 'unknown' });
    port.apply.mockResolvedValueOnce({ status: 'applied', reviewId: otherId });
    expect(await flow.confirm(reauthInput)).toEqual({ status: 'unknown' });
    port.apply.mockResolvedValueOnce({ status: 'held' });
    expect(await flow.confirm(reauthInput)).toEqual({ status: 'held' });
    port.apply.mockImplementationOnce(async () => { controlled.on = false; return { status: 'applied', reviewId }; });
    expect(await flow.confirm(reauthInput)).toEqual({ status: 'unknown' });
    expect(port.apply).toHaveBeenCalledTimes(5);
    expect(port.read).toHaveBeenCalledTimes(10);
  });
});
