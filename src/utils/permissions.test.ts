import { describe, it, expect } from 'vitest';
import { mergePermissions, checkRecordPermission, checkShiftPermission, checkManagementPermission, PRESET_MANAGER_PERMISSIONS, PRESET_STAFF_PERMISSIONS, FULL_PERMISSIONS, type RolePermissions } from './permissions';

describe('mergePermissions', () => {
  it('returns EMPTY when given no roles', () => {
    expect(mergePermissions([]).records.view).toBe('none');
  });
  it('permit wins: all > assigned > none', () => {
    const r = mergePermissions([PRESET_STAFF_PERMISSIONS, PRESET_MANAGER_PERMISSIONS]);
    expect(r.records.view).toBe('all');
    expect(r.records.delete).toBe('all');
  });
  it('management: true wins', () => {
    const r = mergePermissions([PRESET_STAFF_PERMISSIONS, PRESET_MANAGER_PERMISSIONS]);
    expect(r.management.staffs).toBe(true);
    expect(r.management.accounts).toBe(false);
    expect(r.management.backupStatus).toBe(true);
  });
  it('treats missing new management keys as false', () => {
    const legacy = {
      records: PRESET_MANAGER_PERMISSIONS.records,
      shifts: PRESET_MANAGER_PERMISSIONS.shifts,
      management: {
        staffs: true,
        clients: true,
        accounts: true,
        organization: true,
        integrations: true,
        auditLogs: true,
        reports: true,
      },
    } as RolePermissions;
    const r = mergePermissions([legacy]);
    expect(r.management.roles).toBe(false);
    expect(r.management.organizationDelete).toBe(false);
    expect(r.management.backupStatus).toBe(false);
  });
  it('merges role management dangerous permissions', () => {
    const roleManager: RolePermissions = {
      ...PRESET_STAFF_PERMISSIONS,
      management: { ...PRESET_STAFF_PERMISSIONS.management, roles: true, organizationDelete: true },
    };
    const r = mergePermissions([PRESET_STAFF_PERMISSIONS, roleManager]);
    expect(checkManagementPermission(r, 'roles')).toBe(true);
    expect(checkManagementPermission(r, 'organizationDelete')).toBe(true);
  });
});
describe('checkRecordPermission', () => {
  it('all: allows regardless of assigned', () => expect(checkRecordPermission(FULL_PERMISSIONS, 'view', false)).toBe(true));
  it('assigned: allows only when assigned', () => {
    expect(checkRecordPermission(PRESET_STAFF_PERMISSIONS, 'view', false)).toBe(false);
    expect(checkRecordPermission(PRESET_STAFF_PERMISSIONS, 'view', true)).toBe(true);
  });
  it('none: always denies', () => expect(checkRecordPermission(PRESET_STAFF_PERMISSIONS, 'delete', true)).toBe(false));
});

describe('checkShiftPermission', () => {
  it('all: allows regardless of assigned', () => {
    expect(checkShiftPermission(FULL_PERMISSIONS, 'edit', false)).toBe(true);
  });

  it('assigned: allows only assigned shifts or assigned-client shifts', () => {
    expect(checkShiftPermission(PRESET_STAFF_PERMISSIONS, 'view', true)).toBe(true);
    expect(checkShiftPermission(PRESET_STAFF_PERMISSIONS, 'view', false)).toBe(false);
  });

  it.each(['create', 'edit'] as const)('requires all for shift %s without changing the stored scope', action => {
    const legacy = {
      ...PRESET_STAFF_PERMISSIONS,
      shifts: { ...PRESET_STAFF_PERMISSIONS.shifts, [action]: 'assigned' },
    } satisfies RolePermissions;
    const effective = mergePermissions([legacy]);
    expect(effective.shifts[action]).toBe('assigned');
    expect(checkShiftPermission(effective, action, true)).toBe(false);
    expect(checkShiftPermission(effective, action, false)).toBe(false);
    expect(checkShiftPermission(FULL_PERMISSIONS, action, true)).toBe(true);
    expect(checkShiftPermission(FULL_PERMISSIONS, action, false)).toBe(true);
  });

  it('none: denies shift mutations', () => {
    expect(checkShiftPermission(PRESET_STAFF_PERMISSIONS, 'create', true)).toBe(false);
    expect(checkShiftPermission(PRESET_STAFF_PERMISSIONS, 'delete', true)).toBe(false);
  });
});
