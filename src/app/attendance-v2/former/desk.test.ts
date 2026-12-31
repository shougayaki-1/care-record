import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFormerDesks, submitFormerContact } from './desk';

const f = vi.hoisted(() => ({ enabled: vi.fn(), auth: vi.fn(), rpc: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@/features/attendance-v2/access/runtimeSwitch', () => ({ isAttendanceV2RuntimePermitted: f.enabled }));
vi.mock('@/utils/supabase/auth', () => ({ getAuthedUser: f.auth, createSessionClient: async () => ({ rpc: f.rpc }) }));
const pin = { id: crypto.randomUUID(), sessionId: crypto.randomUUID() };
const desk = crypto.randomUUID();
beforeEach(() => {
  vi.resetAllMocks();
  f.enabled.mockReturnValue(true);
  f.auth.mockResolvedValue(pin);
});

describe('retired worker desk', () => {
  it('makes no queries with the runtime disabled', async () => {
    f.enabled.mockReturnValue(false);
    expect(await readFormerDesks()).toBeNull();
    expect(f.auth).not.toHaveBeenCalled();
    expect(f.rpc).not.toHaveBeenCalled();
  });
  it('rejects an unrelated column and does not publish a partial result', async () => {
    f.rpc.mockResolvedValueOnce({ data: [desk] }).mockResolvedValueOnce({
      data: { statements: [], correctionOpen: false, worker: pin.id },
    });
    expect(await readFormerDesks()).toBeNull();
  });
  it('does not show results after switching sessions', async () => {
    f.rpc.mockResolvedValueOnce({ data: [desk] }).mockResolvedValueOnce({ data: { statements: [], correctionOpen: false } });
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
