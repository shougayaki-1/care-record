import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFormerDesks, submitFormerContact } from './desk';

const f = vi.hoisted(() => ({ auth: vi.fn(), rpc: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@/utils/supabase/auth', () => ({ getAuthedUser: f.auth, createSessionClient: async () => ({ rpc: f.rpc }) }));
const pin = { id: crypto.randomUUID(), sessionId: crypto.randomUUID() };
const desk = crypto.randomUUID();
beforeEach(() => {
  vi.resetAllMocks();
  f.auth.mockResolvedValue(pin);
});

describe('retired worker desk', () => {
  it('uses only a legitimate returned desk and accepts a confirmed zero', async () => {
    const statements = [{ from: '2026-01-01', through: '2026-01-31', lastDay: '2026-04-30', gross: 0, rate: 1200, seconds: 0 }];
    f.rpc.mockResolvedValueOnce({ data: [desk] }).mockResolvedValueOnce({ data: { office: '事業所', statements, correctionOpen: false } });
    expect(await readFormerDesks()).toEqual({ pin, desks: [{ desk, office: '事業所', statements, correctionOpen: false }] });
  });
  it('rejects an unrelated column and does not publish a partial result', async () => {
    f.rpc.mockResolvedValueOnce({ data: [desk] }).mockResolvedValueOnce({
      data: { office: '事業所', statements: [], correctionOpen: false, worker: pin.id },
    });
    expect(await readFormerDesks()).toBeNull();
  });
  it('keeps another authorized desk when one office is ineligible', async () => {
    const valid = { office: '所属先', statements: [], correctionOpen: true, lastDay: '2026-04-01' };
    f.rpc.mockResolvedValueOnce({ data: [crypto.randomUUID(), desk] })
      .mockResolvedValueOnce({ data: null }).mockResolvedValueOnce({ data: valid });
    expect(await readFormerDesks()).toEqual({ pin, desks: [{ desk, ...valid }] });
    expect(f.rpc).toHaveBeenLastCalledWith('payroll_former_desk', { p_action: 'view', p_day: null, p_desk: desk, p_request: null });
  });
  it('submits a correction only with a dated request and returns the receipt', async () => {
    const form = new FormData();
    form.set('purpose', 'correction');
    form.set('day', '2026-01-09');
    const receipt = crypto.randomUUID();
    f.rpc.mockResolvedValueOnce({ data: { receipt } });
    expect(await submitFormerContact(pin, desk, form)).toBe(receipt);
    expect(f.rpc).toHaveBeenLastCalledWith('payroll_former_desk', {
      p_action: 'correction', p_day: '2026-01-09', p_desk: desk, p_request: expect.any(String),
    });
  });
  it('does not show results after switching sessions', async () => {
    f.rpc.mockResolvedValueOnce({ data: [desk] }).mockResolvedValueOnce({ data: { office: '事業所', statements: [], correctionOpen: false } });
    f.auth.mockResolvedValueOnce(pin).mockResolvedValueOnce(pin).mockResolvedValueOnce({ ...pin, sessionId: crypto.randomUUID() });
    expect(await readFormerDesks()).toBeNull();
  });
  it('refuses to forward a date on an inquiry, duplicated choices or a stale form', async () => {
    const form = new FormData();
    form.set('purpose', 'inquiry');
    form.set('day', '2026-02-01');
    expect(await submitFormerContact(pin, desk, form)).toBeNull();
    form.delete('day');
    form.append('purpose', 'disclosure');
    expect(await submitFormerContact(pin, desk, form)).toBeNull();
    form.set('purpose', 'disclosure');
    expect(await submitFormerContact({ ...pin, sessionId: crypto.randomUUID() }, desk, form)).toBeNull();
    expect(f.rpc).not.toHaveBeenCalled();
  });
});
