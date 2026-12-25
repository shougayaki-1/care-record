import { describe, expect, it, vi } from 'vitest';
import { attendanceV2SetupModeAdmin } from './setupModeAdmin';

const organizationId = '00000000-0000-4000-8000-000000000001';
const decisionId = '00000000-0000-4000-8000-000000000002';
const reviewId = '00000000-0000-4000-8000-000000000003';
const alternateId = '00000000-0000-4000-8000-000000000004';
const selection = { organizationId, decisionId };
const confirmation = { ...selection, reviewId, password: 'fixture-no-real-password' };
const approval = { status: 'ready', review: {
  decisionId, reviewId, action: 'start', organizationLabel: '合成事業所', expectedModeVersion: 12,
  reviewExpiresAt: '2026-12-23T09:12:00Z', canReauthenticateWithPassword: true,
} } as const;
const proofToken = 'x'.repeat(43);
function fixture() {
  const control = { enabled: true };
  const ports = {
    enabled: () => control.enabled,
    read: vi.fn(async (): Promise<unknown> => approval),
    checkPassword: vi.fn(async () => ({ token: proofToken })),
    apply: vi.fn(async (): Promise<unknown> => ({ status: 'applied', reviewId, modeVersion: 13 })),
  };
  return { ...ports, control, service: attendanceV2SetupModeAdmin(ports) };
}

describe('setup publisher server adapter', () => {
  it('uses its own explicit gate, accepting no caller-supplied mode, actor, or review provenance', async () => {
    const f = fixture();
    await expect(f.service.read({ ...selection, mode: 'setup-only' })).resolves.toEqual({ status: 'denied' });
    await expect(f.service.confirm({ ...confirmation, mode: 'formal' })).resolves.toEqual({ status: 'denied' });
    await expect(f.service.confirm({ ...confirmation, reviewer: alternateId })).resolves.toEqual({ status: 'denied' });
    f.control.enabled = false;
    await expect(f.service.read(selection)).resolves.toEqual({ status: 'denied' });
    await expect(f.service.confirm(confirmation)).resolves.toEqual({ status: 'denied' });
    expect(f.read).not.toHaveBeenCalled();
    expect(f.checkPassword).not.toHaveBeenCalled();
    expect(f.apply).not.toHaveBeenCalled();
  });

  it('requires the reviewed choice and current dedicated proof without returning it', async () => {
    const f = fixture();
    await expect(f.service.confirm({ ...confirmation, reviewId: alternateId })).resolves.toEqual({ status: 'denied' });
    expect(f.checkPassword).not.toHaveBeenCalled();
    await expect(f.service.confirm(confirmation)).resolves.toEqual({ status: 'applied', modeVersion: 13 });
    expect(f.checkPassword).toHaveBeenCalledExactlyOnceWith(confirmation.password, { ...selection, reviewId });
    expect(f.apply).toHaveBeenCalledExactlyOnceWith({ ...selection, reviewId, reauthToken: proofToken });
  });

  it.each([{ expectedModeVersion: 14 }, { action: 'finish' }, { reviewId: alternateId }, { canReauthenticateWithPassword: false }])(
    'never dispatches when independently checked review facts change mid-confirm %o', async patch => {
      const f = fixture();
      f.read.mockResolvedValueOnce(approval).mockResolvedValueOnce({ ...approval, review: { ...approval.review, ...patch } });
      await expect(f.service.confirm(confirmation)).resolves.toEqual({ status: 'held' });
      expect(f.apply).not.toHaveBeenCalled();
    },
  );

  it('stops before dispatch if the setup switch is disabled during password verification', async () => {
    const f = fixture();
    f.checkPassword.mockImplementationOnce(async () => { f.control.enabled = false; return { token: proofToken }; });
    await expect(f.service.confirm(confirmation)).resolves.toEqual({ status: 'denied' });
    expect(f.apply).not.toHaveBeenCalled();
  });

  it('replies unknown without a retry if the transport fails or returns a mismatched receipt', async () => {
    const f = fixture();
    f.apply.mockRejectedValueOnce(new Error('Synthetic failure')).mockResolvedValueOnce({ status: 'applied', reviewId: alternateId, modeVersion: 13 });
    await expect(f.service.confirm(confirmation)).resolves.toEqual({ status: 'unknown' });
    expect(f.apply).toHaveBeenCalledTimes(1);
    await expect(f.service.confirm(confirmation)).resolves.toEqual({ status: 'unknown' });
    expect(f.apply).toHaveBeenCalledTimes(2);
  });
});
