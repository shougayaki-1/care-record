import { describe, expect, it } from 'vitest';
import { changePermissions, distinctLabel, offsetDate, settingChange, type AttendanceGrant } from './settings';

describe('ordinary account permissions and roster', () => {
  it('preserves independent subjects while switching group and office scope', () => {
    const existing: AttendanceGrant = { permission: 'payroll_manage', scope: 'staff', targetId: 'a' };
    const all = { scope: 'all' as const, targetId: null, label: '全員' };
    const group = { scope: 'group' as const, targetId: 'b', label: 'B' };
    const changed = changePermissions([existing], 'payroll_read', [all, group]);
    expect(changed).toEqual([existing, { permission: 'payroll_read', scope: 'group', targetId: 'b' }]);
    expect(changePermissions(changed, 'payroll_read', [group, all])).toEqual([
      existing, { permission: 'payroll_read', scope: 'all', targetId: null },
    ]);
    expect(changePermissions(changed, 'payroll_read', [])).toEqual([existing]);
  });

  it('distinguishes duplicate names and keeps a unique name readable', () => {
    const rows = [{ id: '1', name: 'A' }, { id: '2', name: 'A' }, { id: '3', name: 'B' }];
    expect(distinctLabel(rows[0], rows)).not.toBe(distinctLabel(rows[1], rows));
    expect(distinctLabel(rows[2], rows)).toBe('B');
  });

  it('converts the last day to an exclusive date across leap and year boundaries', () => {
    expect(offsetDate('2024-03-01', -1)).toBe('2024-02-29');
    expect(offsetDate('2026-12-31', 1)).toBe('2027-01-01');
    expect(offsetDate(null, 1)).toBe('');
    expect(settingChange.safeParse({ kind: 'group', name: '   ' }).success).toBe(false);
  });
});
