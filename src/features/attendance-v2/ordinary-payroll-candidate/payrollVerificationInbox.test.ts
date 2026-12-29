import { describe, expect, it, vi } from 'vitest';
import { pinWorkspace } from '@/app/app/attendance-v2/admin/identity/additional/additionalIdentityWeb';
import { ordinaryPayrollCandidateReader, type PayrollCandidatePage } from './ordinaryPayrollCandidateReader';
import { readVerificationInbox, verificationWorkspace, type VerificationSource } from './payrollVerificationInbox';

const id = (n: number) => 'a0000000-0000-4000-8000-' + String(n).padStart(12, '0');
const principal = { organizationId: id(100), actorId: id(101), sessionId: id(102) };
const workspace = pinWorkspace(principal);
const first = { direction: 'first' } as const;
const deadline = Date.now() + 600_000;
const cases = Array.from({ length: 21 }, (_, i) => ({
  caseId: id(i), workerLabel: '合成職員' + i, periodStart: '2027-01-01', periodEndExclusive: '2027-02-01',
  expiresAt: new Date(deadline).toISOString(),
}));

function fixture() {
  let enabled = true;
  const p = {
    permitted: () => enabled,
    readWorkspace: vi.fn(async () => principal),
    list: vi.fn(async (_org: string, page: PayrollCandidatePage) => {
      const anchor = 'anchorCaseId' in page ? cases.findIndex(c => c.caseId === page.anchorCaseId) : -1;
      const start = page.direction === 'before' ? Math.max(0, anchor - 20) : anchor + 1;
      const end = page.direction === 'before' ? anchor : Math.min(cases.length, start + 20);
      return { status: 'ready', cases: cases.slice(start, end),
        previousCaseId: start > 0 ? id(start) : null, nextCaseId: end < cases.length ? id(end - 1) : null };
    }),
    read: vi.fn(),
  };
  const assigned = vi.fn(async (caseId: string, source: VerificationSource) => ({
    pin: { caseId, workspace, deadline, digest: 'private proof' },
    stage: 'review' as const, progress: 'pending' as const,
    kind: source === 'external' ? 'external' as const : 'adjustment' as const,
    amount: 'private amount',
  }));
  const reader = ordinaryPayrollCandidateReader(p);
  const ports = { list: reader.list, enabled: p.permitted, assigned };
  return { p, ports, disable: () => { enabled = false; } };
}

describe('verification assignments within an authorized salary directory', () => {
  it('does not read the directory when disabled or perform work on the entry probe', async () => {
    const { ports, p, disable } = fixture();
    expect(await readVerificationInbox(ports, { direction: 'entry' }, 'external')).toBeNull();
    disable();
    expect(await readVerificationInbox(ports, first, 'internal')).toBeNull();
    expect(p.list).not.toHaveBeenCalled();
    expect(ports.assigned).not.toHaveBeenCalled();
  });
  it('uses only the requested source, rechecks after the bounded probes and never serializes private evidence', async () => {
    const { ports, p } = fixture();
    const inbox = await readVerificationInbox(ports, first, 'external');
    expect(ports.assigned.mock.calls).toEqual([0, 1, 2, 3].map(i => [id(i), 'external', expect.any(Function)]));
    expect(p.list).toHaveBeenCalledTimes(2);
    expect(p.list.mock.invocationCallOrder[0]).toBeLessThan(ports.assigned.mock.invocationCallOrder[0]);
    expect(p.list.mock.invocationCallOrder[1]).toBeGreaterThan(ports.assigned.mock.invocationCallOrder[3]);
    expect(inbox?.tasks[0]).toEqual({ caseId: id(0), workerLabel: '合成職員0',
      periodStart: '2027-01-01', periodEndExclusive: '2027-02-01', stage: 'review', progress: 'pending', kind: 'external' });
    expect(JSON.stringify(inbox)).not.toMatch(/private|workspace|expiresAt|deadline|actorId/);
    expect(p.read).not.toHaveBeenCalled();
  });
  it('walks both ways across a full native page, the final one and an empty match window', async () => {
    const { ports } = fixture();
    const filtered = { ...ports, assigned: async (caseId: string, source: VerificationSource) =>
      caseId === id(20) || caseId === id(16) ? ports.assigned(caseId, source) : null };
    let cursor: PayrollCandidatePage = first;
    for (const edge of [3, 7, 11, 15, 19, null]) {
      const result = await readVerificationInbox(filtered, cursor, 'internal');
      expect(result?.nextCaseId).toBe(edge === null ? null : id(edge));
      expect(result?.tasks.map(t => t.caseId)).toEqual(edge === null ? [id(20)] : edge === 19 ? [id(16)] : []);
      if (edge !== null) cursor = { direction: 'after', anchorCaseId: id(edge) };
    }
    for (const edge of [20, 16, 12, 8, 4]) {
      const result = await readVerificationInbox(filtered, { direction: 'before', anchorCaseId: id(edge) }, 'internal');
      expect(result?.previousCaseId).toBe(edge === 4 ? null : id(edge - 4));
      expect(result?.nextCaseId).toBe(id(edge - 1));
      expect(result?.tasks.map(t => t.caseId)).toEqual(edge === 20 ? [id(16)] : []);
    }
  });
  it('does not treat absent or expired assignments as completed or hide other current duties', async () => {
    const { ports } = fixture();
    const inbox = await readVerificationInbox({ ...ports, assigned: async (caseId, source) => {
      if (caseId === id(1)) return null;
      const item = await ports.assigned(caseId, source);
      return caseId === id(0) ? { ...item, pin: { ...item.pin, deadline: Date.now() - 1 } } : item;
    } }, first, 'internal');
    expect(inbox?.tasks.map(t => t.caseId)).toEqual([id(2), id(3)]);
    expect(inbox?.tasks.map(t => t.kind)).toEqual(['adjustment', 'adjustment']);
  });
  it('cannot restore an earlier assignment after a transient session change or failed session check', async () => {
    for (const condition of ['organizationId', 'actorId', 'sessionId', 'missing', 'error']) {
      const { p, ports } = fixture();
      const assigned = vi.fn();
      const observed = await readVerificationInbox({ ...ports, assigned: async (caseId, source, guard) => {
        assigned(caseId);
        const current = {
          permitted: p.permitted,
          workspace: async () => {
            if (condition === 'error') throw new Error('unavailable');
            return condition === 'missing' ? null : { ...principal, [condition]: id(99) };
          },
        };
        if (caseId === id(1)) {
          const first = await verificationWorkspace(current, guard);
          const again = await verificationWorkspace({ ...current, workspace: p.readWorkspace }, guard);
          if (first || again) return ports.assigned(caseId, source);
          return null;
        }
        return ports.assigned(caseId, source);
      } }, first, 'external');
      expect(observed, condition).toBeNull();
      expect(assigned).toHaveBeenCalledTimes(2);
      expect(p.list).toHaveBeenCalledTimes(2);
    }
  });
  it('drops the page when a task comes from another case, source or session', async () => {
    for (const mismatch of ['case', 'scope', 'source']) {
      const { ports } = fixture();
      const mixed = { ...ports, assigned: async (caseId: string, source: VerificationSource) => {
        const item = await ports.assigned(caseId, mismatch === 'source' ? 'external' : source);
        if (mismatch === 'case') item.pin.caseId = id(99);
        if (mismatch === 'scope') item.pin.workspace = 'other';
        return item;
      } };
      expect(await readVerificationInbox(mixed, first, 'internal')).toBeNull();
    }
  });
  it('discards earlier rows if the roster or session changes during probes and stops on OFF', async () => {
    for (const mismatch of ['roster', 'session', 'off', 'read']) {
      const { p, ports, disable } = fixture();
      const inbox = await readVerificationInbox({ ...ports, assigned: async (caseId, source) => {
        if (caseId === id(1)) {
          if (mismatch === 'off') disable();
          if (mismatch === 'read') throw new Error('unavailable');
          if (mismatch === 'session') p.readWorkspace.mockResolvedValue({ ...principal, sessionId: id(99) });
          if (mismatch === 'roster') p.list.mockResolvedValue({ status: 'ready', cases: cases.slice(1, 21),
            previousCaseId: null, nextCaseId: null });
        }
        return ports.assigned(caseId, source);
      } }, first, 'internal');
      expect(inbox).toBeNull();
      if (mismatch === 'off') expect(ports.assigned).toHaveBeenCalledTimes(2);
    }
  });
});
