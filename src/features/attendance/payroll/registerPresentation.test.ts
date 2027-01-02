import { describe, expect, it } from 'vitest';
import type { Row } from './schema';
import { matchesRegisterStatus, registerPhase, registerProgress, validRegisterStatus } from './registerPresentation';

const row: Row = {
  staffId: '40000000-0000-4000-8000-000000000001', name: '合成職員', groupName: null, canManage: true,
  canOpenWork: true, state: 'reviewed', reason: null, contractId: '40000000-0000-4000-8000-000000000002',
  periodStart: '2026-12-16', periodEnd: '2027-01-16', calculated: 2400,
};
const previous = { statementId: '40000000-0000-4000-8000-000000000003', revision: 1, confirmed: 1200 };
describe('給与台帳の表示だけの作業分類', () => {
  it('keeps current confirmation separate from prior confirmed amounts, counts every authorized contract/period and leaves archive apart', () => {
    const rows: Row[] = [
      { ...row, contractId: undefined, periodStart: undefined, periodEnd: undefined, state: 'held', reason: 'terms' },
      { ...row, state: 'held', reason: 'unsealed' },
      { ...row, state: 'held', reason: 'materials' },
      { ...row, state: 'pending', calculated: null, ...previous },
      { ...row, state: 'candidate', ...previous },
      row,
      { ...row, canManage: false },
      { ...row, state: 'finalized', ...previous, calculated: 1200 },
      { ...row, state: 'published', ...previous, calculated: 1200 },
      { ...row, state: 'pending', queue: 'queued', ...previous },
      { ...row, state: 'held', reason: 'future' },
      { ...row, state: 'held', reason: 'archive', ...previous },
      { ...row, state: 'held', reason: 'excluded' },
      { ...row, state: 'held', reason: 'paused' },
    ];
    const progress = registerProgress(rows);
    expect(progress.total).toBe(11);
    expect(progress.phases).toEqual({ prepare: 4, candidate: 1, reviewed: 2, done: 2, waiting: 2, archive: 3 });
    expect(progress.manageable.reviewed).toBe(1);
    expect(progress.preparation).toEqual({ missing: 1, closing: 1, other: 2 });
    expect(rows.filter(row => matchesRegisterStatus(row, 'done'))).toEqual(rows.slice(7, 9));
    expect(rows.filter(row => matchesRegisterStatus(row, 'prepare'))).toEqual(rows.slice(0, 4));
    expect(rows.filter(row => matchesRegisterStatus(row, 'all'))).toEqual(rows);
    expect(registerPhase(rows[3])).not.toBe('done');
    expect(registerProgress([]).total).toBe(0);
  });
  it('preserves legacy state and task filters while accepting only known presentation filters', () => {
    const held: Row = { ...row, state: 'held', reason: 'future' };
    expect(matchesRegisterStatus(held, 'held')).toBe(true);
    expect(matchesRegisterStatus(held, 'future')).toBe(true);
    expect(matchesRegisterStatus(held, 'waiting')).toBe(true);
    expect(matchesRegisterStatus(held, 'prepare')).toBe(false);
    expect(matchesRegisterStatus(held, 'done')).toBe(false);
    for (const status of ['all', 'prepare', 'done', 'waiting', 'pending', 'held', 'candidate', 'reviewed', 'closing']) {
      expect(validRegisterStatus(status)).toBe(true);
    }
    for (const status of ['constructor', 'unknown', '', null]) expect(validRegisterStatus(status)).toBe(false);
  });
});
