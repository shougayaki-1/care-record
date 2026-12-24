import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import SetupModeDecisionPage from './control/[decisionId]/page';
import SetupResponsiblePage from './responsible/[decisionId]/page';
import OfficeSetupCasePage from './office/[caseId]/page';

const mocks = vi.hoisted(() => ({
  scope: vi.fn(),
  office: vi.fn(),
  registerOffice: vi.fn(),
  mode: vi.fn(),
  submitMode: vi.fn(),
  responsible: vi.fn(),
  submitResponsible: vi.fn(),
  notFound: vi.fn(() => { throw new Error('synthetic not found'); }),
}));
vi.mock('next/navigation', () => ({ notFound: mocks.notFound }));
vi.mock('./setupBrowserScope', async original => ({
  ...(await original<typeof import('./setupBrowserScope')>()),
  readSetupBrowserScope: mocks.scope,
}));
vi.mock('@/app/actions/attendanceV2PrivilegeBootstrapSetup', () => ({
  readAttendanceV2PrivilegeBootstrapSetup: mocks.office, registerAttendanceV2PrivilegeBootstrapSetup: mocks.registerOffice,
}));
vi.mock('@/app/actions/attendanceV2SetupMode', () => ({
  readAttendanceV2SetupModeDecision: mocks.mode, confirmAttendanceV2SetupModeDecision: mocks.submitMode,
  readAttendanceV2SetupInitialResponsible: mocks.responsible, confirmAttendanceV2SetupInitialResponsible: mocks.submitResponsible,
}));

const decisionId = '70000000-0000-4000-8000-000000000001';
const reviewId = '70000000-0000-4000-8000-000000000002';
const scope = {
  actorId: '70000000-0000-4000-8000-000000000003',
  organizationId: '70000000-0000-4000-8000-000000000004',
  sessionId: '70000000-0000-4000-8000-000000000005',
};
const base = { decisionId, reviewId, reviewExpiresAt: '2027-04-01T00:00:00Z', canReauthenticateWithPassword: true };
const mode = { ...base, action: 'start', organizationLabel: '合成の事業所', expectedModeVersion: 3 };
const responsible = {
  ...base, action: 'initial', permission: null, employerLabel: '合成雇用主', officeLabel: '合成事業所', recipientLabel: '合成担当者',
  scopeFrom: '2027-02-01', scopeUntil: '2027-03-01', validFrom: '2027-02-01', validUntil: '2027-03-01',
};
const params = { params: Promise.resolve({ decisionId }) };
const caseParams = { params: Promise.resolve({ caseId: decisionId }) };
const office = {
  status: 'ready', stage: 'register', action: 'initial', caseId: decisionId, reviewId,
  employerLabel: '合成雇用主', officeLabel: '合成事業所', recipientLabel: '合成担当者',
  validFrom: '2027-02-01', validUntil: '2027-03-01', expiresAt: base.reviewExpiresAt, canReauthenticateWithPassword: true,
};

describe('isolated initial setup routes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'false');
    vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_SETUP_ENABLED', 'true');
    mocks.scope.mockResolvedValue(scope);
    mocks.mode.mockResolvedValue({ status: 'ready', review: mode });
    mocks.responsible.mockResolvedValue({ status: 'ready', review: responsible });
    mocks.submitMode.mockResolvedValue({ status: 'applied', modeVersion: 4 });
    mocks.submitResponsible.mockResolvedValue({ status: 'applied' });
    mocks.office.mockResolvedValue(office);
    mocks.registerOffice.mockResolvedValue({ status: 'registered', decisionId: reviewId });
  });

  afterEach(() => vi.unstubAllEnvs());

  it('does not use the normal V2 flag as a fallback; disabled setup is not found without session or target lookups', async () => {
    vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'true');
    vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_SETUP_ENABLED', 'false');
    await expect(SetupModeDecisionPage(params)).rejects.toThrow('synthetic not found');
    await expect(SetupResponsiblePage(params)).rejects.toThrow('synthetic not found');
    await expect(OfficeSetupCasePage(caseParams)).rejects.toThrow('synthetic not found');
    expect(mocks.office).not.toHaveBeenCalled();
    expect(mocks.scope).not.toHaveBeenCalled();
    expect(mocks.mode).not.toHaveBeenCalled();
    expect(mocks.responsible).not.toHaveBeenCalled();
  });

  it('rejects an inactive account before accessing either provider', async () => {
    mocks.scope.mockResolvedValue(null);
    await expect(SetupModeDecisionPage(params)).rejects.toThrow('synthetic not found');
    await expect(SetupResponsiblePage(params)).rejects.toThrow('synthetic not found');
    expect(mocks.mode).not.toHaveBeenCalled();
    expect(mocks.responsible).not.toHaveBeenCalled();
  });

  it('uses the dedicated control route while normal V2 is OFF, and submits only the captured approved transition', async () => {
    const element = await SetupModeDecisionPage(params);
    expect(renderToStaticMarkup(element)).toContain('初期設定だけを開始');
    expect(renderToStaticMarkup(element)).not.toContain(scope.sessionId);
    expect(mocks.responsible).not.toHaveBeenCalled();
    expect(mocks.submitMode).not.toHaveBeenCalled();
    const data = new FormData();
    data.set('confirm', 'start-setup-only');
    data.set('password', 'example');
    expect(await element.props.confirmAction('ready', data)).toBe('started');
    expect(mocks.submitMode).toHaveBeenCalledExactlyOnceWith({ organizationId: scope.organizationId, decisionId, reviewId, password: 'example' });
  });

  it('renders only an explicitly authorized hold; no form or normal business navigation is included', async () => {
    mocks.responsible.mockResolvedValueOnce({ status: 'held' });
    const html = renderToStaticMarkup(await SetupResponsiblePage(params));
    expect(html).toContain('確認に必要な根拠が揃っていません');
    expect(html).not.toContain('type="password"');
    expect(html).not.toContain(responsible.recipientLabel);
    expect(html).not.toMatch(/href=|給与|MCP|月次確定/);
  });

  it('does not dispatch an already-rendered designation after the setup-only window closes', async () => {
    const element = await SetupResponsiblePage(params);
    const data = new FormData();
    data.set('confirm', 'designate-initial-responsible');
    data.set('password', 'example');
    mocks.responsible.mockResolvedValueOnce({ status: 'denied' });
    expect(await element.props.confirmAction('ready', data)).toBe('denied');
    expect(mocks.submitResponsible).not.toHaveBeenCalled();
    expect(mocks.submitMode).not.toHaveBeenCalled();
  });

  it('has no executable independent-evidence step in an otherwise authorized office review', async () => {
    mocks.office.mockResolvedValueOnce({ ...office, stage: 'review' });
    const html = renderToStaticMarkup(await OfficeSetupCasePage(caseParams));
    expect(html).toContain('独立確認は、担当者の初期設定受付から進めてください');
    expect(html).not.toContain('type="password"');
    expect(html).not.toContain(scope.sessionId);
    expect(html).not.toContain('independentBasisId');
    expect(mocks.registerOffice).not.toHaveBeenCalled();
  });

  it('registers one independently confirmed office case without pretending to designate the responsible actor', async () => {
    const element = await OfficeSetupCasePage(caseParams);
    expect(renderToStaticMarkup(element)).toContain('雇用主と事業所の対応を初期登録');
    const data = new FormData();
    data.set('confirm', 'register-setup-case');
    data.set('password', 'example');
    expect(await element.props.confirmAction('ready', data)).toBe('forwarded');
    expect(mocks.registerOffice).toHaveBeenCalledExactlyOnceWith({
      organizationId: scope.organizationId, caseId: decisionId, reviewId, password: 'example',
    });
    expect(mocks.submitResponsible).not.toHaveBeenCalled();
  });
});
