import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadPayrollPolicyReview, type PayrollPolicyReviewAdapters } from './loadPayrollPolicyReview';
import type { ReviewedPolicyCatalog } from './reviewedPolicyCatalog';

vi.mock('server-only', () => ({}));
beforeEach(() => { vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'true'); });
afterEach(() => { vi.unstubAllEnvs(); });

type Source = NonNullable<Awaited<ReturnType<PayrollPolicyReviewAdapters['readVersionedPolicyCandidate']>>>;
const selection = { actorKey: 'private-actor', workspaceId: 'private-workspace', officeId: 'private-office', effectiveOn: '2032-02-29' };
const pins = { settings: 'settings-1', proposal: 'proposal-1', document: 'document-id', documentRevision: 'document-1', catalog: 'catalog-1' };
const versions = { modeVersion: 1, resultVersion: 2, grantVersion: 3 };
const access = {
  selection, pins, ...versions, mode: 'formal',
  actor: { active: true, officeMembership: true, grants: ['configure'] },
  target: { tenantMatches: true, sameOffice: true, isSelf: false },
} as const;
const catalog: ReviewedPolicyCatalog = {
  status: 'approved-non-sensitive', binding: { ...selection, ...pins, ...versions },
  scopeLabels: { office: '合成事業所', settings: '設定初版', document: '合成規程' },
  fields: [
    { key: 'rate', label: '合成単価', type: { kind: 'number', canonicalUnit: 'yen' }, clauses: ['article-1', 'article-2'] },
    { key: 'basis', label: '基準', type: { kind: 'choice', choices: ['day', 'week'] }, clauses: ['article-3'] },
  ],
};
const scope = { workspaceId: selection.workspaceId, scopeId: selection.officeId, level: 'office' } as const;
const source: Source = {
  current: { scope, effectiveOn: selection.effectiveOn, settingsVersion: pins.settings, coverage: 'complete', fields: [
    { key: 'rate', type: { kind: 'number', canonicalUnit: 'yen' }, current: { kind: 'set', value: 0 } },
    { key: 'basis', type: { kind: 'choice', choices: ['day', 'week'] }, current: { kind: 'set', value: 'week' } },
  ] },
  proposal: { scope, effectiveOn: selection.effectiveOn, expectedSettingsVersion: pins.settings,
    documentId: pins.document, documentVersion: pins.documentRevision, entries: [
      { key: 'rate', clause: 'article-1', kind: 'reviewed', candidate: 100 },
      { key: 'basis', clause: 'article-3', kind: 'reviewed', candidate: 'day' },
    ] },
  proposalRevision: pins.proposal,
  fieldLabels: [{ key: 'rate', label: '合成単価' }, { key: 'basis', label: '基準' }],
  display: {
    office: { officeId: selection.officeId, label: '合成事業所' },
    settings: { version: pins.settings, label: '設定初版' },
    document: { version: pins.documentRevision, label: '合成規程' },
  },
};

function fixture(publication: ReviewedPolicyCatalog | null = catalog, input: Source = source) {
  return {
    resolveCurrentConfigurationAccess: vi.fn<PayrollPolicyReviewAdapters['resolveCurrentConfigurationAccess']>().mockResolvedValue(access),
    readApprovedPolicyCatalog: vi.fn<PayrollPolicyReviewAdapters['readApprovedPolicyCatalog']>().mockResolvedValue(publication),
    readVersionedPolicyCandidate: vi.fn<PayrollPolicyReviewAdapters['readVersionedPolicyCandidate']>().mockResolvedValue(input),
  };
}

describe('independently approved payroll policy display catalog', () => {
  it.each([null, ...Object.keys(catalog.binding).map(key => ({
    ...catalog, binding: { ...catalog.binding, [key]: 'different' },
  }))])('holds a missing or differently bound publication before loading values %#', async publication => {
    const adapters = fixture(publication);
    expect(await loadPayrollPolicyReview(selection, adapters)).toEqual({ state: 'held' });
    expect(adapters.readVersionedPolicyCandidate).not.toHaveBeenCalled();
  });

  it('checks authority and the runtime switch before crossing each read boundary', async () => {
    const revoked = fixture();
    revoked.resolveCurrentConfigurationAccess.mockResolvedValueOnce(access).mockResolvedValueOnce(null);
    expect(await loadPayrollPolicyReview(selection, revoked)).toEqual({ state: 'unavailable' });
    expect(revoked.readVersionedPolicyCandidate).not.toHaveBeenCalled();
    const stopped = fixture();
    stopped.readApprovedPolicyCatalog.mockImplementationOnce(async () => {
      vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'false');
      return catalog;
    });
    expect(await loadPayrollPolicyReview(selection, stopped)).toEqual({ state: 'unavailable' });
    expect(stopped.readVersionedPolicyCandidate).not.toHaveBeenCalled();
  });

  it('does not trust a self-consistent source in place of approved labels, types, choices or reviewed clauses', async () => {
    const [rate, basis] = catalog.fields;
    const patches: ReviewedPolicyCatalog[] = [
      { ...catalog, scopeLabels: { ...catalog.scopeLabels, document: '別資料' } },
      { ...catalog, fields: [rate, rate] },
      { ...catalog, fields: [rate, { ...basis, key: 'other' }] },
      { ...catalog, fields: [rate, { ...basis, label: '異なる基準' }] },
      { ...catalog, fields: [rate, { ...basis, type: { kind: 'boolean' } }] },
      { ...catalog, fields: [{ ...rate, type: { kind: 'number', canonicalUnit: 'hour' } }, basis] },
      { ...catalog, fields: [rate, { ...basis, type: { kind: 'choice', choices: ['day', 'week', 'month'] } }] },
      { ...catalog, fields: [{ ...rate, clauses: ['article-1', 'article-1'] }, basis] },
      { ...catalog, fields: [{ ...rate, clauses: ['article-3'] }, basis] },
    ];
    for (const publication of patches) {
      expect(await loadPayrollPolicyReview(selection, fixture(publication))).toEqual({ state: 'held' });
    }
    const labels = [{ key: 'rate', label: '基 準' }, source.fieldLabels[1]];
    expect(await loadPayrollPolicyReview(selection, fixture({ ...catalog, fields: [{ ...rate, label: '基 準' }, basis] },
      { ...source, fieldLabels: labels }))).toEqual({ state: 'held' });
  });

  it('holds unlisted choices, cross-field clauses and a source-defined extra field without echoing them', async () => {
    const extra = { key: 'private-extra', type: { kind: 'boolean' }, current: { kind: 'set', value: true } } as const;
    const mismatches: Source[] = [
      { ...source, current: { ...source.current, fields: [...source.current.fields, extra] },
        fieldLabels: [...source.fieldLabels, { key: extra.key, label: '非公開項目' }] },
      { ...source, proposal: { ...source.proposal, entries: [
        { key: 'basis', clause: 'article-3', kind: 'reviewed', candidate: 'private-choice' },
      ] } },
      { ...source, proposal: { ...source.proposal, entries: [
        { key: 'rate', clause: 'article-3', kind: 'reviewed', candidate: 100 },
      ] } },
    ];
    for (const input of mismatches) {
      expect(await loadPayrollPolicyReview(selection, fixture(catalog, input))).toStrictEqual({ state: 'held' });
    }
  });

  it('keeps an independent snapshot of the publication across subsequent reads', async () => {
    const publication = { ...catalog, scopeLabels: { ...catalog.scopeLabels } };
    const adapters = fixture(publication);
    adapters.readVersionedPolicyCandidate.mockImplementationOnce(async () => {
      publication.scopeLabels.document = '未確認資料';
      return { ...source, display: { ...source.display, document: { ...source.display.document, label: '未確認資料' } } };
    });
    expect(await loadPayrollPolicyReview(selection, adapters)).toStrictEqual({ state: 'held' });
  });

  it.each(['', ' ', 'article 1', 'article-1\n'])('rejects malformed references even when unused: %j', async clause => {
    const [rate, basis] = catalog.fields;
    const publication = { ...catalog, fields: [{ ...rate, clauses: ['article-1', clause] }, basis] };
    expect(await loadPayrollPolicyReview(selection, fixture(publication))).toEqual({ state: 'held' });
  });

  it('keeps only the question for missing evidence and holds an unauthorized reference instead', async () => {
    const withClause = (clause: string) => fixture(catalog, {
      ...source, proposal: { ...source.proposal, entries: [
        ...source.proposal.entries, { key: 'rate', clause, kind: 'reviewed', candidate: 100 },
      ] },
    });
    const result = await loadPayrollPolicyReview(selection, withClause(' '));
    if (result.state !== 'review') throw new Error('expected a question');
    expect(result.questions).toEqual([{ reason: 'missing-clause', label: '合成単価' }]);
    expect(result.rows.map(row => row.label)).toEqual(['基準']);
    expect(JSON.stringify(result)).not.toMatch(/article-1|100|yen/);
    for (const clause of ['article 1', 'unlisted']) {
      expect(await loadPayrollPolicyReview(selection, withClause(clause))).toEqual({ state: 'held' });
    }
  });

  it('X04 discards an intervening edit and asks about conflicting reviewed clauses on a fresh read', async () => {
    const adapters = fixture();
    const revised = { ...pins, settings: 'settings-2', proposal: 'proposal-2', catalog: 'catalog-2' };
    const changed = { ...access, pins: revised };
    adapters.resolveCurrentConfigurationAccess.mockResolvedValueOnce(access).mockResolvedValueOnce(access).mockResolvedValue(changed);
    expect(await loadPayrollPolicyReview(selection, adapters)).toEqual({ state: 'unavailable' });
    expect(await loadPayrollPolicyReview(selection, adapters)).toEqual({ state: 'held' });
    adapters.readApprovedPolicyCatalog.mockResolvedValue({
      ...catalog, binding: { ...catalog.binding, ...revised }, scopeLabels: { ...catalog.scopeLabels, settings: '設定改定版' },
    });
    adapters.readVersionedPolicyCandidate.mockResolvedValue({
      ...source, proposalRevision: revised.proposal,
      display: { ...source.display, settings: { version: revised.settings, label: '設定改定版' } },
      current: { ...source.current, settingsVersion: revised.settings, fields: [
        { ...source.current.fields[0], current: { kind: 'set', value: 50 } }, source.current.fields[1],
      ] },
      proposal: { ...source.proposal, expectedSettingsVersion: revised.settings,
        entries: [...source.proposal.entries, { key: 'rate', clause: 'article-2', kind: 'reviewed', candidate: 200 }] },
    });
    const result = await loadPayrollPolicyReview(selection, adapters);
    expect(result).toMatchObject({ state: 'review', questions: [{ label: '合成単価', reason: 'conflicting-proposals' }] });
    if (result.state !== 'review') throw new Error('expected refreshed preview');
    expect(result.rows).toContainEqual({ label: '合成単価', current: { kind: 'set', value: 50 },
      difference: { kind: 'unresolved' }, clauses: ['article-1', 'article-2'], valueKind: 'number', canonicalUnit: 'yen' });
    expect(result.rows).toContainEqual({ label: '基準', current: { kind: 'set', value: 'week' },
      difference: { kind: 'changed', candidate: 'day' }, clauses: ['article-3'], valueKind: 'choice' });
    expect(JSON.stringify(result)).not.toMatch(/private-|settings-|catalog-|proposal-|document-|actorKey|grantVersion/);
  });
});
