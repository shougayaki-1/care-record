import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadPayrollExportPreflight, type PayrollExportPreflightAdapters,
  type PayrollExportSelection } from './loadPayrollExportPreflight';

vi.mock('server-only', () => ({}));
beforeEach(() => { vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'true'); });
afterEach(() => { vi.unstubAllEnvs(); });

type Access = NonNullable<Awaited<ReturnType<PayrollExportPreflightAdapters['resolveCurrentFormalAccess']>>>;
type Web = NonNullable<Awaited<ReturnType<PayrollExportPreflightAdapters['readFinalizedWebRows']>>>;
type Output = NonNullable<Awaited<ReturnType<PayrollExportPreflightAdapters['readApprovedOutputCandidate']>>>;
type Evidence = { template: Output['template']; webFinal: Web; proposedOutput: Output['batch'] };

const scope = { workspaceId: 'fixture-workspace', officeId: 'fixture-office', periodKey: 'fixture-closed-pay-period' };
const selection = { actorKey: 'fixture-actor', scope, templateId: 'fixture-template', format: 'csv' } as const satisfies PayrollExportSelection;
const pins = { finalized: 'fixture-finalized', rules: 'fixture-rules', template: 'fixture-template-r3', formalApproval: 'fixture-formal-approval' };
const access = {
  selection, mode: 'formal', modeVersion: 3, resultVersion: 8, grantVersion: 11, pins,
  actor: { active: true, officeMembership: true, grants: ['export-formal'] },
  target: { tenantMatches: true, sameOffice: true, isSelf: false },
  finalResultCurrent: true, formalPayrollUseApproved: true, separationPermits: true,
} satisfies Access;
const template = {
  schemaVersion: 1, templateId: selection.templateId, revision: pins.template, format: 'csv', encoding: 'utf-8-bom',
  columns: [
    { source: 'record_id', heading: '識別子' },
    { source: 'worked_time', heading: '実働分', unit: 'minutes', decimalPlaces: 0 },
    { source: 'gross_yen', heading: '確定額' },
  ],
} as const;
const rows = [
  { source: 'final', id: '00001', workedSeconds: 120, grossYen: 135000 },
  { source: 'final', id: '00002', workedSeconds: 60, grossYen: 0 },
] as const;
const version = { scope, finalized: pins.finalized, rules: pins.rules, template: pins.template };
const webFinal = { source: 'published-web', complete: true, version, rows } as const;
const proposedOutput = {
  source: 'approved-output', complete: true, version, rows: [rows[1], rows[0]], approvalRevision: pins.formalApproval,
} as const;
const evidence = { template, webFinal, proposedOutput } satisfies Evidence;

function fixture(start: Access | null = access, read: Evidence | null = evidence,
  middle: Access | null = start, end: Access | null = middle) {
  return {
    resolveCurrentFormalAccess: vi.fn<PayrollExportPreflightAdapters['resolveCurrentFormalAccess']>()
      .mockResolvedValueOnce(start).mockResolvedValueOnce(middle).mockResolvedValue(end),
    readFinalizedWebRows: vi.fn<PayrollExportPreflightAdapters['readFinalizedWebRows']>().mockResolvedValue(read?.webFinal ?? null),
    readApprovedOutputCandidate: vi.fn<PayrollExportPreflightAdapters['readApprovedOutputCandidate']>()
      .mockResolvedValue(read ? { template: read.template, batch: read.proposedOutput } : null),
  };
}

describe('Internal payroll output preflight (#305, synthetic sources only)', () => {
  it('defaults OFF without evaluating the selection', async () => {
    const invalid = { ...selection, get actorKey(): never { throw new Error('must not read'); } };
    expect(await loadPayrollExportPreflight(invalid)).toEqual({ state: 'unavailable' });
  });

  it.each([
    { actorKey: 'other-actor' }, { scope: { ...scope, officeId: 'other-office' } },
    { scope: { ...scope, periodKey: 'other-period' } }, { templateId: 'other-template' },
  ] satisfies Partial<PayrollExportSelection>[])('does not start either source if the admitted selection differs: %o', async patch => {
    const adapters = fixture({ ...access, selection: { ...selection, ...patch } });
    expect(await loadPayrollExportPreflight(selection, adapters)).toEqual({ state: 'unavailable' });
    expect(adapters.readFinalizedWebRows).not.toHaveBeenCalled();
    expect(adapters.readApprovedOutputCandidate).not.toHaveBeenCalled();
  });

  it.each([
    { mode: 'off' }, { mode: 'comparison' }, { mode: 'normal-stop' }, { mode: 'emergency-stop' },
    { actor: { ...access.actor, grants: ['simulate', 'view-own'] } },
    { formalPayrollUseApproved: false }, { finalResultCurrent: false }, { separationPermits: false }, { grantVersion: 0 },
    { target: { ...access.target, sameOffice: false } },
  ] satisfies Partial<Access>[])('requires explicit formal-scope permission, approval and current final state: %o', async (patch) => {
    const adapters = fixture({ ...access, ...patch });
    expect(await loadPayrollExportPreflight(selection, adapters)).toEqual({ state: 'unavailable' });
    expect(adapters.readFinalizedWebRows).not.toHaveBeenCalled();
    expect(adapters.readApprovedOutputCandidate).not.toHaveBeenCalled();
  });

  it('does not read finalized rows or quietly choose CSV for Excel', async () => {
    const excel = { ...selection, format: 'excel' } as const;
    const adapters = fixture({ ...access, selection: excel });
    expect(await loadPayrollExportPreflight(excel, adapters)).toEqual({ state: 'held', reason: 'unverified-format' });
    expect(adapters.readFinalizedWebRows).not.toHaveBeenCalled();
    expect(adapters.readApprovedOutputCandidate).not.toHaveBeenCalled();
  });

  it.each([
    { modeVersion: 4 }, { resultVersion: 9 }, { grantVersion: 12 }, { mode: 'normal-stop' },
    { pins: { ...pins, formalApproval: 'renewed-approval' } },
    { pins: { ...pins, template: 'new-template' } },
    { selection: { ...selection, scope: { ...scope, officeId: 'other-office' } } },
    { actor: { ...access.actor, grants: ['simulate'] } }, { formalPayrollUseApproved: false },
    { finalResultCurrent: false }, { separationPermits: false },
  ] satisfies Partial<Access>[])('stops the candidate read when current gate or evidence changed during the Web read: %o', async (patch) => {
    const adapters = fixture(access, evidence, { ...access, ...patch });
    expect(await loadPayrollExportPreflight(selection, adapters)).toEqual({ state: 'unavailable' });
    expect(adapters.readFinalizedWebRows).toHaveBeenCalledWith(selection, pins);
    expect(adapters.readApprovedOutputCandidate).not.toHaveBeenCalled();
  });

  it('does not distinguish missing Web data if authority disappeared during the read', async () => {
    const lost = fixture(access, null, null);
    expect(await loadPayrollExportPreflight(selection, lost)).toEqual({ state: 'unavailable' });
    expect(lost.readApprovedOutputCandidate).not.toHaveBeenCalled();
  });

  it.each([null, { ...webFinal, complete: false },
    { ...webFinal, version: { ...version, finalized: 'old' } },
    { ...webFinal, version: { ...version, scope: { ...scope, officeId: 'other-office' } } },
  ])('does not read the candidate for an absent, incomplete, mis-scoped or stale Web batch', async (first) => {
    const adapters = fixture();
    adapters.readFinalizedWebRows.mockResolvedValue(first);
    expect(await loadPayrollExportPreflight(selection, adapters)).toEqual({ state: 'held', reason: 'stale-or-incomplete' });
    expect(adapters.readApprovedOutputCandidate).not.toHaveBeenCalled();
  });

  it.each([
    { first: [] }, { first: [rows[0], rows[0]] },
    { first: [{ ...rows[0], source: 'planned' }] }, { first: [{ ...rows[0], workedSeconds: -1 }] },
  ] satisfies { first: Web['rows'] }[])('does not read the candidate for nonfinal or invalid Web rows', async ({ first }) => {
    const adapters = fixture();
    adapters.readFinalizedWebRows.mockResolvedValue({ ...webFinal, rows: first });
    expect(await loadPayrollExportPreflight(selection, adapters)).toEqual({ state: 'held', reason: 'unmatched-rows' });
    expect(adapters.readApprovedOutputCandidate).not.toHaveBeenCalled();
  });

  it.each([
    { reason: 'over the 200-code-unit limit', id: '界'.repeat(201) },
    { reason: 'unpaired surrogate', id: '識別\ud800' },
    { reason: 'unsupported control code point', id: '識別\u200b子' },
  ])('does not read the output candidate for an unrepresentable Web record ID: $reason', async ({ id }) => {
    const first = { ...rows[0], id };
    const adapters = fixture(access, {
      ...evidence, webFinal: { ...webFinal, rows: [first, rows[1]] },
      proposedOutput: { ...proposedOutput, rows: [{ ...first }, rows[1]] },
    });
    expect(await loadPayrollExportPreflight(selection, adapters)).toEqual({ state: 'held', reason: 'formatting' });
    expect(adapters.readApprovedOutputCandidate).not.toHaveBeenCalled();
  });

  it('preserves well-formed Unicode up to 200 code units and reads the independent candidate', async () => {
    const first = { ...rows[0], id: '界'.repeat(198) + '🍎' };
    const adapters = fixture(access, {
      ...evidence, webFinal: { ...webFinal, rows: [first, rows[1]] },
      proposedOutput: { ...proposedOutput, rows: [rows[1], { ...first }] },
    });
    expect(await loadPayrollExportPreflight(selection, adapters)).toEqual({
      state: 'checked', kind: 'canonical_csv_preflight', rowCount: 2, encoding: 'utf-8-bom',
    });
    expect(adapters.readApprovedOutputCandidate).toHaveBeenCalledExactlyOnceWith(selection, pins);
  });

  it('suppresses counts if approval is revoked while the candidate is being read', async () => {
    const adapters = fixture(access, evidence, access, { ...access, formalPayrollUseApproved: false });
    expect(await loadPayrollExportPreflight(selection, adapters)).toEqual({ state: 'unavailable' });
    expect(adapters.resolveCurrentFormalAccess).toHaveBeenCalledTimes(3);
    expect(adapters.readApprovedOutputCandidate).toHaveBeenCalledExactlyOnceWith(selection, pins);
  });

  it.each([
    { ...proposedOutput, complete: false },
    { ...proposedOutput, version: { ...version, scope: { ...scope, officeId: 'other-office' } } },
    { ...proposedOutput, version: { ...version, finalized: 'old' } },
    { ...proposedOutput, version: { ...version, template: 'old-template' } },
  ])('holds incomplete or stale batches even with matching values', async (proposed) => {
    expect(await loadPayrollExportPreflight(selection, fixture(access, { ...evidence, proposedOutput: proposed })))
      .toEqual({ state: 'held', reason: 'stale-or-incomplete' });
  });

  it.each([
    [{ ...rows[0], source: 'estimate' }, rows[1]] as const,
    [{ ...rows[0], grossYen: 135001 }, rows[1]],
    [rows[0], rows[0]], [rows[0]], [],
  ].map((proposed) => ({ proposed })))('does not accept estimates, different values, duplicates or incomplete row sets', async ({ proposed }) => {
    expect(await loadPayrollExportPreflight(selection, fixture(access, {
      ...evidence, proposedOutput: { ...proposedOutput, rows: proposed },
    }))).toEqual({ state: 'held', reason: 'unmatched-rows' });
  });

  it('holds a mismatched or unsupported template and a conversion that would round even one row', async () => {
    expect(await loadPayrollExportPreflight(selection, fixture(access, { ...evidence, template: { ...template, revision: 'wrong' } })))
      .toEqual({ state: 'held', reason: 'unsupported-template' });
    const fractionalRows = [rows[0], { ...rows[1], workedSeconds: 61 }];
    expect(await loadPayrollExportPreflight(selection, fixture(access, {
      ...evidence, webFinal: { ...webFinal, rows: fractionalRows }, proposedOutput: { ...proposedOutput, rows: [...fractionalRows] },
    }))).toEqual({ state: 'held', reason: 'formatting' });
  });

  it('does not count a mislabeled or aliased source as independent verification', async () => {
    const wrong = fixture();
    wrong.readApprovedOutputCandidate.mockResolvedValue({
      template, batch: { ...webFinal } as unknown as Output['batch'],
    });
    expect(await loadPayrollExportPreflight(selection, wrong)).toEqual({ state: 'held', reason: 'stale-or-incomplete' });

    const aliased = fixture(access, { ...evidence, proposedOutput: { ...proposedOutput, rows: webFinal.rows } });
    expect(await loadPayrollExportPreflight(selection, aliased)).toEqual({ state: 'held', reason: 'stale-or-incomplete' });
    expect(await loadPayrollExportPreflight(selection, fixture())).toMatchObject({ state: 'checked', rowCount: 2 });
  });

  it('never treats a prior or unbound output candidate as issued under a current renewed approval', async () => {
    const renewed = { ...access, pins: { ...pins, formalApproval: 'approval-next' } };
    const old = fixture(renewed);
    expect(await loadPayrollExportPreflight(selection, old)).toEqual({ state: 'held', reason: 'stale-or-incomplete' });
    expect(old.resolveCurrentFormalAccess).toHaveBeenCalledTimes(3);
    expect(old.readApprovedOutputCandidate).toHaveBeenCalledExactlyOnceWith(selection, renewed.pins);

    const unbound = { source: proposedOutput.source, complete: true, version, rows: proposedOutput.rows };
    const missing = fixture(renewed);
    missing.readApprovedOutputCandidate.mockResolvedValue({ template, batch: unbound as unknown as Output['batch'] });
    expect(await loadPayrollExportPreflight(selection, missing)).toEqual({ state: 'held', reason: 'stale-or-incomplete' });

    // An independent Web snapshot has no export approval pin. Only the
    // separately approved candidate is issued again under the new version.
    expect(await loadPayrollExportPreflight(selection, fixture(renewed, {
      ...evidence, proposedOutput: { ...proposedOutput, approvalRevision: renewed.pins.formalApproval },
    }))).toEqual({ state: 'checked', rowCount: 2, kind: 'canonical_csv_preflight', encoding: 'utf-8-bom' });
  });

  it('does not start or continue either source read once the process switch is OFF', async () => {
    const adapters = fixture();
    vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'false');
    expect(await loadPayrollExportPreflight(selection, adapters)).toEqual({ state: 'unavailable' });
    expect(adapters.resolveCurrentFormalAccess).not.toHaveBeenCalled();

    vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'true');
    adapters.readFinalizedWebRows.mockImplementationOnce(async () => {
      vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'false');
      return webFinal;
    });
    expect(await loadPayrollExportPreflight(selection, adapters)).toEqual({ state: 'unavailable' });
    expect(adapters.readFinalizedWebRows).toHaveBeenCalledTimes(1);
    expect(adapters.readApprovedOutputCandidate).not.toHaveBeenCalled();
  });

  it('withholds even the count if disabled during the second source read', async () => {
    const adapters = fixture();
    adapters.readApprovedOutputCandidate.mockImplementationOnce(async () => {
      vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'false');
      return { template, batch: proposedOutput };
    });
    expect(await loadPayrollExportPreflight(selection, adapters)).toEqual({ state: 'unavailable' });
    expect(adapters.resolveCurrentFormalAccess).toHaveBeenCalledTimes(2);
  });

  it('returns only minimal check metadata, not formal rows, amounts, IDs or a file', async () => {
    const result = await loadPayrollExportPreflight(selection, fixture());
    expect(result).toEqual({ state: 'checked', kind: 'canonical_csv_preflight', rowCount: 2, encoding: 'utf-8-bom' });
    expect(JSON.stringify(result)).not.toMatch(/00001|135000|fixture-/);
  });

  it('does not expose internal read failure or whether data existed after revocation', async () => {
    const rejecting = fixture();
    rejecting.readApprovedOutputCandidate.mockRejectedValue(new Error('internal private error'));
    expect(await loadPayrollExportPreflight(selection, rejecting)).toEqual({ state: 'unavailable' });
    expect(await loadPayrollExportPreflight(selection, fixture(access, null, null))).toEqual({ state: 'unavailable' });
  });
});
