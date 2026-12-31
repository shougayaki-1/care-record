import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { reviewRateProposal } from './reviewRateProposal';
vi.mock('server-only', () => ({}));
beforeEach(() => vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'true'));
afterEach(() => vi.unstubAllEnvs());
const binding = { actor: 'a', office: 'o', connector: 'c', generation: 1 };
const authority = {
  actor: { active: true, officeMembership: true, grants: ['configure', 'simulate'] },
  target: { tenantMatches: true, sameOffice: true, isSelf: false },
  mode: 'formal', modeVersion: 1, resultVersion: 2, workspace: 'w', documentId: 'rules', documentVersion: 'v3',
  requestedBinding: binding, capabilityEnabled: true,
  consent: { binding, active: true, identityConfirmationCurrent: true, independentlyApprovedSensitiveClasses: [],
    grants: [{ operation: 'draft', disclosure: 'non-personal-settings' },
      { operation: 'simulate', disclosure: 'non-personal-settings' }] },
} as const;
const scope = { level: 'office', workspaceId: 'w', scopeId: 'o' } as const;
const effectiveOn = '2026-12-01';
const snapshot = { scope, effectiveOn, settingsVersion: 's1', coverage: 'complete',
  fields: [{ key: 'hourly', type: { kind: 'number', canonicalUnit: 'yen' }, current: { kind: 'set', value: 1200 } }] } as const;
const proposal = { scope, effectiveOn, expectedSettingsVersion: 's1', documentId: 'rules', documentVersion: 'v3',
  entries: [{ key: 'hourly', kind: 'reviewed', clause: 'art4', candidate: 1300 }] } as const;
it('X04 確認済み条項だけで試算、競合時は旧案を止め現行額と再提示', () => {
  expect(reviewRateProposal(authority, snapshot, proposal, 8)).toMatchObject({ state: 'preview', trialYen: 10400, apply: false });
  const changed = { ...snapshot, settingsVersion: 's2',
    fields: [{ ...snapshot.fields[0], current: { kind: 'set', value: 1250 } }] } as const;
  expect(reviewRateProposal(authority, changed, proposal, 8)).toMatchObject({ state: 'reconfirm', apply: false,
    review: { settingsVersion: 's2', rows: [{ current: { value: 1250 }, clauses: ['art4'] }] } });
  expect(proposal.expectedSettingsVersion).toBe('s1');
  expect(changed.fields[0].current.value).toBe(1250);
});
it('不足の確認と権限・資料版の拒否を区別', () => {
  expect(reviewRateProposal(authority, snapshot, { ...proposal, entries: [] }, 8)).toMatchObject({ state: 'clarify' });
  for (const change of [{ documentVersion: 'v4' }, { capabilityEnabled: false },
    { actor: { ...authority.actor, grants: ['configure'] as const } }])
    expect(reviewRateProposal({ ...authority, ...change }, snapshot, proposal, 8)).toEqual({ state: 'unavailable' });
});
