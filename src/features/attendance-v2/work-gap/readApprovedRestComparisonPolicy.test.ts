import { describe, expect, it, vi } from 'vitest';
import { readApprovedRestComparisonPolicy, type ApprovedRestSettingPorts } from './readApprovedRestComparisonPolicy';

type Proof = NonNullable<Awaited<ReturnType<ApprovedRestSettingPorts['readApprovedBinding']>>>;
type Data = Extract<Awaited<ReturnType<ApprovedRestSettingPorts['readScopedSettings']>>, { status: 'authorized-complete' }>;
const target = {
  tenantId: 'synthetic-tenant', organizationId: 'synthetic-office', employerId: 'synthetic-employer',
  staffId: 'synthetic-staff', dateJst: '2028-02-04', ruleRevision: 'synthetic-rules-r4',
};
const origin = { layer: 'staff', sourceId: 'private-source', revisionId: 'private-origin-r6',
  effective: { from: '2028-02-01', until: null } } as const;
const approval: Proof = {
  target, purpose: 'approved-v2-rest-minutes', settingGrantEpoch: 2, approvalRevision: 'synthetic-approved-r2',
  approvedMinimumRestMinutes: 600, allowedLayers: ['staff'], fromDateJst: '2028-02-01', untilDateJstExclusive: '2028-03-01',
  setting: { tenantId: target.tenantId, key: 'synthetic-item-only', onDate: target.dateJst,
    scope: { axis: 'employer-staff', targetId: 'synthetic-approval-bound-axis' },
    versions: { ruleVersion: target.ruleRevision, contextVersion: 'synthetic-binding-r8' } },
  approvedOrigins: [origin],
};
const scoped: Data = {
  status: 'authorized-complete', selection: approval.setting, groupPriorities: [],
  candidates: [{ ...origin, scope: approval.setting.scope, key: approval.setting.key, local: { kind: 'set', value: 600 } }],
};

describe('binding #284 scoped settings to an approved V2 rest comparison policy', () => {
  it('returns the exact approved value only with fresh, matching scope, version, value and all winning origins', async () => {
    const readApprovedBinding = vi.fn().mockResolvedValue(approval);
    const readScopedSettings = vi.fn().mockResolvedValue(scoped);
    await expect(readApprovedRestComparisonPolicy(target, { isRuntimePermitted: () => true, readApprovedBinding, readScopedSettings })).resolves.toStrictEqual({
      source: 'approved', organizationId: target.organizationId, employerId: target.employerId, staffId: target.staffId,
      ruleRevision: target.ruleRevision, policyRevision: approval.approvalRevision,
      fromDateJst: approval.fromDateJst, untilDateJstExclusive: approval.untilDateJstExclusive, minimumRestMinutes: 600,
    });
    expect(readScopedSettings).toHaveBeenCalledExactlyOnceWith(approval.setting);
    expect(readApprovedBinding).toHaveBeenCalledTimes(2);
    expect(readApprovedBinding).toHaveBeenCalledWith(target);
  });

  it('does not read regular settings without an independent current approval and exact policy scope', async () => {
    const readScopedSettings = vi.fn().mockResolvedValue(scoped);
    await expect(readApprovedRestComparisonPolicy(target)).resolves.toBeNull();
    for (const first of [null, { ...approval, target: { ...target, staffId: 'other' } },
      { ...approval, settingGrantEpoch: 0 }, { ...approval, approvedMinimumRestMinutes: 0 },
      { ...approval, setting: { ...approval.setting, tenantId: 'other' } },
      { ...approval, untilDateJstExclusive: target.dateJst }]) {
      await expect(readApprovedRestComparisonPolicy(target, { isRuntimePermitted: () => true, readApprovedBinding: async () => first, readScopedSettings })).resolves.toBeNull();
    }
    expect(readScopedSettings).not.toHaveBeenCalled();
  });

  it('rejects different winning revisions, reused version with changed value, other subject, or incomplete setting access', async () => {
    for (const found of [
      { status: 'incomplete' as const }, { status: 'authorization-unavailable' as const },
      { ...scoped, selection: { ...scoped.selection, scope: { ...scoped.selection.scope, targetId: 'other' } } },
      { ...scoped, candidates: [{ ...scoped.candidates[0], revisionId: 'old' }] },
      { ...scoped, candidates: [{ ...scoped.candidates[0], local: { kind: 'set' as const, value: 601 } }] },
      { ...scoped, candidates: [{ ...scoped.candidates[0], effective: { from: '2028-02-02', until: null } }] },
    ]) {
      await expect(readApprovedRestComparisonPolicy(target, {
        isRuntimePermitted: () => true,
        readApprovedBinding: async () => approval, readScopedSettings: async () => found,
      })).resolves.toBeNull();
    }
  });

  it('cannot treat a sanitized workplace comparison value as a policy authority even if the number matches', async () => {
    const publicOnly = {
      status: 'comparison-only',
      value: 600,
      origins: [{ layer: 'workplace', from: '2028-02-01', until: '2028-03-01' }],
    };
    const readScopedSettings = vi.fn().mockResolvedValue(publicOnly);
    const readApprovedBinding = vi.fn().mockResolvedValue(approval);
    await expect(readApprovedRestComparisonPolicy(target, { isRuntimePermitted: () => true, readApprovedBinding, readScopedSettings })).resolves.toBeNull();
    expect(readScopedSettings).toHaveBeenCalledExactlyOnceWith(approval.setting);
    expect(readApprovedBinding).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['before anything', 0, 0, 0],
    ['during first approval read', 1, 1, 0],
    ['during the settings read', 2, 1, 1],
    ['during the final approval read', 3, 2, 1],
  ])('stops at the global runtime boundary %s despite valid setting approval',
    async (_boundary, stopAfterReads, approvalReads, settingsReads) => {
      let readCount = 0;
      const readApprovedBinding = vi.fn(async () => {
        readCount++;
        return approval;
      });
      const readScopedSettings = vi.fn(async () => {
        readCount++;
        return scoped;
      });
      await expect(readApprovedRestComparisonPolicy(target, {
        isRuntimePermitted: () => readCount < stopAfterReads,
        readApprovedBinding, readScopedSettings,
      })).resolves.toBeNull();
      expect(readApprovedBinding).toHaveBeenCalledTimes(approvalReads);
      expect(readScopedSettings).toHaveBeenCalledTimes(settingsReads);
    });

  it('rechecks the policy-specific approval/epoch independently after reading, rejecting revocation or reuse', async () => {
    for (const latest of [null, { ...approval, settingGrantEpoch: 3 },
      { ...approval, approvalRevision: 'new' }, { ...approval, approvedMinimumRestMinutes: 599 },
      { ...approval, setting: { ...approval.setting, versions: { ...approval.setting.versions, contextVersion: 'new' } } }]) {
      await expect(readApprovedRestComparisonPolicy(target, {
        isRuntimePermitted: () => true,
        readApprovedBinding: vi.fn().mockResolvedValueOnce(approval).mockResolvedValueOnce(latest),
        readScopedSettings: async () => scoped,
      })).resolves.toBeNull();
    }
  });
});
