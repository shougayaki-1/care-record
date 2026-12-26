import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadPayrollPolicyReview, type PayrollPolicyReviewAdapters, type PayrollPolicySelection } from './loadPayrollPolicyReview';

vi.mock('server-only', () => ({}));
beforeEach(() => { vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'true'); });
afterEach(() => { vi.unstubAllEnvs(); });

type Access = NonNullable<Awaited<ReturnType<PayrollPolicyReviewAdapters['resolveCurrentConfigurationAccess']>>>;
type Source = NonNullable<Awaited<ReturnType<PayrollPolicyReviewAdapters['readVersionedPolicyCandidate']>>>;

const selection = { actorKey: 'fixture-actor', workspaceId: 'fixture-workspace', officeId: 'fixture-office', effectiveOn: '2032-02-29' };
const pins = { catalog: 'fixture-catalog', settings: 'fixture-settings', proposal: 'fixture-proposal', document: 'fixture-document', documentRevision: 'fixture-doc-version' };
const access = {
  selection, mode: 'formal', modeVersion: 1, resultVersion: 2, grantVersion: 3, pins,
  actor: { active: true, officeMembership: true, grants: ['configure'] },
  target: { tenantMatches: true, sameOffice: true, isSelf: false },
} satisfies Access;
const scope = { workspaceId: selection.workspaceId, level: 'office', scopeId: selection.officeId } as const;
const source = {
  current: { scope, effectiveOn: selection.effectiveOn, settingsVersion: pins.settings, coverage: 'complete',
    fields: [
      { key: 'daily-limit', type: { kind: 'number', canonicalUnit: 'min' }, current: { kind: 'set', value: 0 } },
      { key: 'bonus-enabled', type: { kind: 'boolean' }, current: { kind: 'set', value: false } },
      { key: 'unknown-current', type: { kind: 'boolean' }, current: { kind: 'unknown' } },
      { key: 'not-proposed', type: { kind: 'boolean' }, current: { kind: 'unset' } },
    ] },
  proposal: { scope, effectiveOn: selection.effectiveOn, expectedSettingsVersion: pins.settings,
    documentId: pins.document, documentVersion: pins.documentRevision, entries: [
      { key: 'daily-limit', clause: 'article-12', kind: 'reviewed', candidate: 60 },
      { key: 'bonus-enabled', clause: 'article-15', kind: 'reviewed', candidate: false },
      { key: 'unknown-current', clause: 'article-16', kind: 'reviewed', candidate: true },
      { key: 'fixture-secret-unknown', clause: 'article-18', kind: 'reviewed', candidate: true },
    ] },
  proposalRevision: pins.proposal,
  display: {
    office: { officeId: selection.officeId, label: 'ひかり事業所' },
    settings: { version: pins.settings, label: '設定 第2版' },
    document: { version: pins.documentRevision, label: '給与規程 第3版' },
  },
  fieldLabels: [
    { key: 'daily-limit', label: '日次上限' }, { key: 'bonus-enabled', label: '手当の設定' },
    { key: 'unknown-current', label: '条件の設定' }, { key: 'not-proposed', label: '追加の設定' },
  ],
} satisfies Source;

function fixture(first: Access | null = access, input: Source | null = source, last: Access | null = first) {
  return {
    resolveCurrentConfigurationAccess: vi.fn<PayrollPolicyReviewAdapters['resolveCurrentConfigurationAccess']>()
      .mockResolvedValueOnce(first).mockResolvedValueOnce(first).mockResolvedValueOnce(last),
    readApprovedPolicyCatalog: vi.fn<PayrollPolicyReviewAdapters['readApprovedPolicyCatalog']>().mockResolvedValue({
      status: 'approved-non-sensitive',
      binding: { ...selection, ...pins, modeVersion: 1, resultVersion: 2, grantVersion: 3 },
      scopeLabels: { office: 'ひかり事業所', settings: '設定 第2版', document: '給与規程 第3版' },
      fields: [
        { key: 'daily-limit', label: '日次上限', type: { kind: 'number', canonicalUnit: 'min' }, clauses: ['article-12'] },
        { key: 'bonus-enabled', label: '手当の設定', type: { kind: 'boolean' }, clauses: ['article-15'] },
        { key: 'unknown-current', label: '条件の設定', type: { kind: 'boolean' }, clauses: ['article-16'] },
        { key: 'not-proposed', label: '追加の設定', type: { kind: 'boolean' }, clauses: [] },
      ],
    }),
    readVersionedPolicyCandidate: vi.fn<PayrollPolicyReviewAdapters['readVersionedPolicyCandidate']>().mockResolvedValue(input),
  };
}

describe('Internal payroll policy review (#287, synthetic sources only)', () => {
  it('defaults OFF without adapters and exposes no settings', async () => {
    const unreadable = { ...selection, get officeId(): never { throw new Error('must not inspect'); } };
    expect(await loadPayrollPolicyReview(unreadable)).toEqual({ state: 'unavailable' });
  });

  it.each([
    { actorKey: 'other-actor' }, { workspaceId: 'other-workspace' }, { effectiveOn: '2032-03-01' },
  ] satisfies Partial<PayrollPolicySelection>[])('does not read a settings source for a different resolved selection: %o', async patch => {
    const adapters = fixture({ ...access, selection: { ...selection, ...patch } });
    expect(await loadPayrollPolicyReview(selection, adapters)).toEqual({ state: 'unavailable' });
    expect(adapters.readVersionedPolicyCandidate).not.toHaveBeenCalled();
  });

  it('rejects an impossible civil date before resolving access', async () => {
    const adapters = fixture();
    expect(await loadPayrollPolicyReview({ ...selection, effectiveOn: '2031-02-29' }, adapters))
      .toEqual({ state: 'unavailable' });
    expect(adapters.resolveCurrentConfigurationAccess).not.toHaveBeenCalled();
  });

  it.each([
    { mode: 'off' }, { mode: 'comparison' }, { mode: 'normal-stop' }, { mode: 'emergency-stop' },
    { actor: { ...access.actor, grants: ['simulate', 'view-own', 'view-employer-total'] } },
    { target: { ...access.target, sameOffice: false } },
    { selection: { ...selection, officeId: 'other-office' } },
    { grantVersion: 0 },
  ] satisfies Partial<Access>[])('requires a current explicit scope-specific configure grant: %o', async (patch) => {
    const adapters = fixture({ ...access, ...patch });
    expect(await loadPayrollPolicyReview(selection, adapters)).toEqual({ state: 'unavailable' });
    expect(adapters.readVersionedPolicyCandidate).not.toHaveBeenCalled();
  });

  it.each([
    { ...access, grantVersion: 4 },
    { ...access, modeVersion: 2 },
    { ...access, resultVersion: 3 },
    { ...access, pins: { ...pins, settings: 'new-settings' } },
    { ...access, pins: { ...pins, documentRevision: 'new-document' } },
    { ...access, pins: { ...pins, catalog: 'new-catalog' } },
    { ...access, pins: { ...pins, proposal: 'new-proposal' } },
    { ...access, actor: { ...access.actor, grants: [] } },
    null,
  ] satisfies (Access | null)[])('discards a result after changed authority or source pins', async (latest) => {
    expect(await loadPayrollPolicyReview(selection, fixture(access, source, latest))).toEqual({ state: 'unavailable' });
  });

  it('does not project known internal references as field labels, units, choice values or clause references', async () => {
    const fields = source.current.fields;
    const entries = source.proposal.entries;
    const unsuitable: Source[] = [
      { ...source, fieldLabels: [
        { key: 'daily-limit', label: `日次上限 ${selection.actorKey.toUpperCase()}` }, ...source.fieldLabels.slice(1),
      ] },
      { ...source, current: { ...source.current, fields: [
        { ...fields[0], type: { kind: 'number', canonicalUnit: pins.settings } }, ...fields.slice(1),
      ] } },
      { ...source, current: { ...source.current, fields: [
        { key: 'daily-limit', type: { kind: 'choice', choices: [pins.proposal] }, current: { kind: 'set', value: pins.proposal } },
        ...fields.slice(1),
      ] }, proposal: { ...source.proposal, entries: [
        { key: 'daily-limit', clause: 'article-12', kind: 'reviewed', candidate: pins.proposal }, ...entries.slice(1),
      ] } },
      { ...source, proposal: { ...source.proposal, entries: [
        { ...entries[0], clause: pins.document }, ...entries.slice(1),
      ] } },
    ];
    for (const candidate of unsuitable) {
      expect(await loadPayrollPolicyReview(selection, fixture(access, candidate))).toEqual({ state: 'held' });
    }
  });

  it('does not continue the review when the switch stops during the source read', async () => {
    const adapters = fixture();
    vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'false');
    expect(await loadPayrollPolicyReview(selection, adapters)).toEqual({ state: 'unavailable' });
    expect(adapters.resolveCurrentConfigurationAccess).not.toHaveBeenCalled();
    vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'true');
    adapters.readVersionedPolicyCandidate.mockImplementationOnce(async () => {
      vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'false');
      return source;
    });
    expect(await loadPayrollPolicyReview(selection, adapters)).toEqual({ state: 'unavailable' });
    expect(adapters.resolveCurrentConfigurationAccess).toHaveBeenCalledTimes(2);
  });

  it('does not start the candidate read if runtime turns OFF during initial authorization', async () => {
    const adapters = fixture();
    adapters.resolveCurrentConfigurationAccess.mockReset().mockImplementationOnce(async () => {
      vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'false');
      return access;
    });
    expect(await loadPayrollPolicyReview(selection, adapters)).toEqual({ state: 'unavailable' });
    expect(adapters.readVersionedPolicyCandidate).not.toHaveBeenCalled();
  });

  it.each([
    { ...source, proposalRevision: 'old-proposal' },
    { ...source, proposal: { ...source.proposal, documentVersion: 'other-document-version' } },
    { ...source, current: { ...source.current, scope: { ...scope, level: 'worker' } } },
    { ...source, current: { ...source.current, effectiveOn: '2032-03-01' } },
    { ...source, fieldLabels: [] },
    { ...source, display: { ...source.display, office: { ...source.display.office, officeId: 'another-office' } } },
    { ...source, display: { ...source.display, settings: { ...source.display.settings, version: 'old-settings' } } },
    { ...source, display: { ...source.display, document: { ...source.display.document, version: 'old-document' } } },
    { ...source, display: { ...source.display, document: { ...source.display.document, label: `版 ${pins.documentRevision}` } } },
    { ...source, display: { ...source.display, document: { ...source.display.document, label: '給与規程\n第3版' } } },
  ] satisfies Source[])('holds values when target/date/version/labels are not pinned', async (wrong) => {
    expect(await loadPayrollPolicyReview(selection, fixture(access, wrong))).toEqual({ state: 'held' });
  });

  it('returns explicit zero and false, scoped clause references, and only the questions requiring review', async () => {
    const result = await loadPayrollPolicyReview(selection, fixture());
    if (result.state !== 'review') throw new Error('expected a scoped synthetic review');
    const row = (label: string) => result.rows.find(field => field.label === label);
    expect(row('日次上限')).toMatchObject({ current: { kind: 'set', value: 0 }, difference: { kind: 'changed', candidate: 60 },
      clauses: ['article-12'], valueKind: 'number', canonicalUnit: 'min' });
    expect(row('手当の設定')).toMatchObject({ current: { kind: 'set', value: false },
      difference: { kind: 'unchanged', candidate: false }, clauses: ['article-15'] });
    expect(row('条件の設定')).toMatchObject({ current: { kind: 'unknown' }, difference: { kind: 'unresolved' } });
    expect(row('追加の設定')).toMatchObject({ current: { kind: 'unset' }, difference: { kind: 'not-proposed' } });
    expect(result.questions).toEqual([
      { reason: 'unknown-setting' }, { label: '条件の設定', reason: 'current-unknown' },
    ]);
    expect(JSON.stringify(result)).not.toMatch(/fixture-|daily-limit|unknown-current/);
  });
});
