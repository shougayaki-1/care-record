import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AttendanceUseGrant, EmployerDesignation } from '../privileged-delegation/privilegeLifecycle';
import type { AttendancePrivilegeActor, AttendancePrivilegeScope } from '../privileged-delegation/privilegeScope';
import { loadWorkerPayrollExportPreflight, type WorkerPayrollExportReaders } from './loadWorkerPayrollExportPreflight';

const auth = vi.hoisted(() => vi.fn());
vi.mock('@/utils/supabase/auth', () => ({ getAuthedUser: auth }));

type Current = NonNullable<Awaited<ReturnType<WorkerPayrollExportReaders['readCurrentAuthority']>>>;
type Web = NonNullable<Awaited<ReturnType<WorkerPayrollExportReaders['readPublishedWorker']>>>;
type Output = NonNullable<Awaited<ReturnType<WorkerPayrollExportReaders['readApprovedWorkerCandidate']>>>;
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const site = { organizationId: id(11), employerId: id(12), officeId: id(13) };
const period = { from: '2026-12-01', until: '2027-01-01' };
const scope = { kind: 'worker', ...site, period, groupId: null, staffId: id(15), personId: id(16),
  employmentContractId: id(17), payrollContractId: id(18), assignmentId: id(19) } as const satisfies AttendancePrivilegeScope;
const canonical = { employer: 21, staff: 22, employment: 23, payroll: 24, assignment: 25, account: null,
  accountAuthority: null, incident: null, binding: 31 };
const holder = (n: number): AttendancePrivilegeActor => ({ ...site, actorId: id(n), personId: id(n + 1), identityVersion: n,
  canonical: { ...canonical, account: n, accountAuthority: n + 1, binding: n }, active: true, officeMembership: true });
const reviewer = holder(41);
const issuer = holder(45);
const subjectActorId = id(49);
const session = { id: reviewer.actorId, sessionId: id(51) };
const designation: EmployerDesignation = { ...site, id: id(56), version: 57, active: true, holder: issuer, validity: period, employerDecisionId: id(58) };
const grant: AttendanceUseGrant = { id: id(61), version: 62, active: true, validity: period, grantee: reviewer, scope,
  operation: 'payroll-export-formal', relation: 'other', issuedByPersonId: issuer.personId, issuedAtJst: '2026-12-19',
  issuanceDecisionId: id(63), basis: { kind: 'direct', id: designation.id, version: designation.version } };
const selection = { scope, templateId: 'fixture-template', format: 'csv' } as const;
const pins = { subjectRowId: '00042', publishedWebVersion: 71, rulesVersion: 72, resultVersion: 73, templateVersion: 74,
  formalApprovalVersion: 75, artifactVersion: 76, templateRevision: 'fixture-cut-v2' };
const artifact = { scope, formalApprovalVersion: pins.formalApprovalVersion, resultVersion: pins.resultVersion,
  templateVersion: pins.templateVersion, artifactVersion: pins.artifactVersion, current: true };
const stamp = (value: string, version: number) => ({ id: value, version, ...period, registeredAt: '2026-11-28T01:00:00Z', approvedAt: '2026-11-28T02:00:00Z' });
const subjectIdentity = { actorId: subjectActorId, personId: scope.personId, legacyStaffId: id(77), authorizationDate: '2026-12-22', actorAuthorityVersion: 88,
  scope: { organizationId: scope.organizationId, employerId: scope.employerId, staffId: scope.staffId, assignmentId: scope.assignmentId,
    employmentContractId: scope.employmentContractId, payrollContractId: scope.payrollContractId, date: period.from },
  incidentVersion: null, employer: stamp(scope.employerId, canonical.employer), staff: stamp(scope.staffId, canonical.staff),
  employment: stamp(scope.employmentContractId, canonical.employment), payroll: stamp(scope.payrollContractId, canonical.payroll),
  assignment: stamp(scope.assignmentId, canonical.assignment), account: stamp(id(78), 26) };
const authority = {
  selection, session, interactiveBrowser: true, subjectActorId, subjectIdentity, pins,
  use: { actor: reviewer, mode: 'formal', modeVersion: 81, resultVersion: pins.resultVersion, grant,
    basis: { designation }, target: { scope, canonical, identityVersion: 82, authoritativePeriod: period }, separationPermits: true, artifact },
} as const satisfies Current;
const row = { id: pins.subjectRowId, workedSeconds: 120, grossYen: 17093, source: 'final' } as const;
const web = { source: 'published-web', scope, complete: true, publishedWebVersion: pins.publishedWebVersion,
  rulesVersion: pins.rulesVersion, resultVersion: pins.resultVersion, rows: [row] } as const satisfies Web;
const template = { schemaVersion: 1, templateId: selection.templateId, revision: pins.templateRevision, format: 'csv', encoding: 'utf-8-bom',
  columns: [{ source: 'record_id', heading: '識別子' }, { source: 'worked_time', heading: '実働分', unit: 'minutes', decimalPlaces: 0 },
    { source: 'gross_yen', heading: '確定額' }] } as const;
const output = { source: 'approved-output', scope, complete: true, template, format: 'csv', templateId: selection.templateId,
  resultVersion: pins.resultVersion, rulesVersion: pins.rulesVersion, templateVersion: pins.templateVersion,
  templateRevision: pins.templateRevision, formalApprovalVersion: pins.formalApprovalVersion, artifactVersion: pins.artifactVersion,
  rows: [{ ...row }] } as const satisfies Output;

const currentReaders = () => ({ readCurrentAuthority: vi.fn<WorkerPayrollExportReaders['readCurrentAuthority']>().mockResolvedValue(authority),
  readPublishedWorker: vi.fn<WorkerPayrollExportReaders['readPublishedWorker']>().mockResolvedValue(web),
  readApprovedWorkerCandidate: vi.fn<WorkerPayrollExportReaders['readApprovedWorkerCandidate']>().mockResolvedValue(output) });
const unavailable = { state: 'unavailable' };
const stale = { state: 'held', reason: 'stale-or-incomplete' };
beforeEach(() => {
  vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'true');
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-21T15:00:01Z'));
  auth.mockReset().mockResolvedValue(session);
});
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });

describe('one-worker formal output preflight, fictional evidence only', () => {
  it('performs independent same-worker checks, with no row, authority, artifact or file in the response', async () => {
    const port = currentReaders();
    await expect(loadWorkerPayrollExportPreflight(selection, port)).resolves.toStrictEqual({
      state: 'checked', kind: 'canonical_csv_preflight', rowCount: 1, encoding: 'utf-8-bom',
    });
    expect(port.readCurrentAuthority).toHaveBeenCalledTimes(3);
    expect(port.readPublishedWorker).toHaveBeenCalledExactlyOnceWith(selection, session, pins);
    expect(port.readApprovedWorkerCandidate).toHaveBeenCalledExactlyOnceWith(selection, session, pins);
  });

  it('leaves the process and both sources untouched when OFF or not configured', async () => {
    const port = currentReaders();
    await expect(loadWorkerPayrollExportPreflight(selection)).resolves.toEqual(unavailable);
    vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'false');
    await expect(loadWorkerPayrollExportPreflight(selection, port)).resolves.toEqual(unavailable);
    expect(auth).not.toHaveBeenCalled();
    expect(port.readCurrentAuthority).not.toHaveBeenCalled();
    expect(port.readPublishedWorker).not.toHaveBeenCalled();
  });

  it.each([
    { use: { ...authority.use, grant: { ...grant, operation: 'payroll-simulate' } } },
    { use: { ...authority.use, grant: { ...grant, operation: 'payroll-retrieve-output' } } },
    { use: { ...authority.use, artifact: undefined } },
    { use: { ...authority.use, artifact: { ...artifact, current: false } } },
    { use: { ...authority.use, separationPermits: false } },
    { use: { ...authority.use, mode: 'comparison' } },
    { use: { ...authority.use, target: { ...authority.use.target, scope: { ...scope, employerId: id(80) } } } },
    { use: { ...authority.use, target: { ...authority.use.target, canonical: { ...canonical, payroll: 29 } } } },
    { subjectIdentity: { ...subjectIdentity, assignment: { ...subjectIdentity.assignment, until: '2026-12-31' } } },
  ] as Partial<Current>[])('denies unmatched formal evidence before reading either source %#', async patch => {
    const port = currentReaders();
    port.readCurrentAuthority.mockResolvedValue({ ...authority, ...patch });
    await expect(loadWorkerPayrollExportPreflight(selection, port)).resolves.toEqual(unavailable);
    expect(port.readPublishedWorker).not.toHaveBeenCalled();
    expect(port.readApprovedWorkerCandidate).not.toHaveBeenCalled();
  });

  it.each([{ rows: [] }, { rows: [row, { ...row, id: '00043' }] }, { rows: [{ ...row, id: '00043' }] },
    { scope: { ...scope, period: { ...period, until: '2027-02-01' } } }, { publishedWebVersion: 170 },
  ] satisfies Partial<Web>[])('never expands a single-worker grant into an office inventory or stale read %#', async patch => {
    const port = currentReaders();
    port.readPublishedWorker.mockResolvedValue({ ...web, ...patch });
    await expect(loadWorkerPayrollExportPreflight(selection, port)).resolves.toEqual(stale);
    expect(port.readApprovedWorkerCandidate).not.toHaveBeenCalled();
  });

  it.each([{ formalApprovalVersion: 175 }, { artifactVersion: 176 }, { templateVersion: 174 }, { templateRevision: 'old-layout' },
    { scope: { ...scope, staffId: id(99) } }, { scope: { ...scope, assignmentId: id(99) } }, { rows: [row] },
    { rows: [{ ...row }, { ...row, id: '00043' }] },
  ] satisfies Partial<Output>[])('requires independent output issuance, its own current approval and the exact worker %#', async patch => {
    const port = currentReaders();
    port.readApprovedWorkerCandidate.mockResolvedValue({ ...output, ...patch });
    await expect(loadWorkerPayrollExportPreflight(selection, port)).resolves.toEqual(stale);
  });

  it('suppresses even the check metadata after a session switch or fresh approval/issue change', async () => {
    const port = currentReaders();
    auth.mockResolvedValueOnce(session).mockResolvedValueOnce({ ...session, sessionId: id(250) });
    await expect(loadWorkerPayrollExportPreflight(selection, port)).resolves.toEqual(unavailable);
    expect(port.readApprovedWorkerCandidate).not.toHaveBeenCalled();

    const second = currentReaders();
    second.readCurrentAuthority.mockResolvedValueOnce(authority).mockResolvedValueOnce(authority).mockResolvedValueOnce({
      ...authority, pins: { ...pins, formalApprovalVersion: 175 },
      use: { ...authority.use, artifact: { ...artifact, formalApprovalVersion: 175 } },
    });
    await expect(loadWorkerPayrollExportPreflight(selection, second)).resolves.toEqual(unavailable);
    expect(second.readApprovedWorkerCandidate).toHaveBeenCalledOnce();
  });

  it('denies a newer actor authority ledger generation without changing the session or original account link', async () => {
    const port = currentReaders();
    const actor = { ...reviewer, canonical: { ...reviewer.canonical, accountAuthority: 900 } };
    port.readCurrentAuthority.mockResolvedValueOnce(authority).mockResolvedValueOnce(authority).mockResolvedValueOnce({
      ...authority, use: { ...authority.use, actor, grant: { ...grant, grantee: actor } },
    });
    await expect(loadWorkerPayrollExportPreflight(selection, port)).resolves.toEqual(unavailable);
    expect(port.readApprovedWorkerCandidate).toHaveBeenCalledOnce();
  });

  it('denies output if the subject account-authority version changes without changing credentials or scope', async () => {
    const port = currentReaders();
    port.readCurrentAuthority.mockResolvedValueOnce(authority).mockResolvedValueOnce(authority).mockResolvedValueOnce({
      ...authority, subjectIdentity: { ...subjectIdentity, actorAuthorityVersion: 890 },
    });
    await expect(loadWorkerPayrollExportPreflight(selection, port)).resolves.toEqual(unavailable);
    expect(port.readApprovedWorkerCandidate).toHaveBeenCalledOnce();
  });

  it('declines Excel after authority without touching data, and holds an inexact CSV conversion', async () => {
    const port = currentReaders();
    const excel = { ...selection, format: 'excel' } as const;
    port.readCurrentAuthority.mockResolvedValue({ ...authority, selection: excel });
    await expect(loadWorkerPayrollExportPreflight(excel, port)).resolves.toEqual({ state: 'held', reason: 'unverified-format' });
    expect(port.readPublishedWorker).not.toHaveBeenCalled();

    const precision = currentReaders();
    precision.readPublishedWorker.mockResolvedValue({ ...web, rows: [{ ...row, workedSeconds: 121 }] });
    precision.readApprovedWorkerCandidate.mockResolvedValue({ ...output, rows: [{ ...row, workedSeconds: 121 }] });
    await expect(loadWorkerPayrollExportPreflight(selection, precision)).resolves.toEqual({ state: 'held', reason: 'formatting' });
  });

  it('stops before the independent read if the process stops during the first read', async () => {
    const port = currentReaders();
    port.readPublishedWorker.mockImplementation(async () => { vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'false'); return web; });
    await expect(loadWorkerPayrollExportPreflight(selection, port)).resolves.toEqual(unavailable);
    expect(port.readApprovedWorkerCandidate).not.toHaveBeenCalled();
  });
});
