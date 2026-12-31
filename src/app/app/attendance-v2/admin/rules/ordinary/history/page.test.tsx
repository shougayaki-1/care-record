// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ThemeProvider } from '@/components/ui/mui';
import theme from '@/theme';
import RuleHistoryPage from './page';
import { RULE_HISTORY_PATH } from './ruleHistoryWeb';

const f = vi.hoisted(() => ({
  permitted: vi.fn(), readWorkspace: vi.fn(), scopes: vi.fn(), versions: vi.fn(), version: vi.fn(),
  notFound: vi.fn(() => { throw Error('synthetic notFound'); }),
}));
vi.mock('next/navigation', () => ({ notFound: f.notFound }));
vi.mock('./ruleHistoryPorts', () => ({ ruleHistoryPorts: f }));

const workspace = {
  organizationId: '59000000-0000-4000-8000-000000000001',
  actorId: '59000000-0000-4000-8000-000000000002',
  sessionId: '59000000-0000-4000-8000-000000000003',
};
const q = { grant: '4', from: '2026-07-01', until: '2026-08-01', asOf: '2026-07-02T09:30' };
const result = {
  status: 'ready', state: 'held', versions: [], next: null, expiresAt: '2999-01-01T00:00:00Z',
  workerLabel: '合成職員', officeLabel: '合成事業所', scopeFrom: '2026-07-01', scopeUntil: '2026-09-01',
  asOf: '2026-07-02T09:30:00+09:00',
};
const renderRoute = async (query: Record<string, string>) =>
  render(<ThemeProvider theme={theme}>{await RuleHistoryPage({ searchParams: Promise.resolve(query) })}</ThemeProvider>);

describe('rule history period filter (synthetic route)', () => {
  beforeEach(() => {
    cleanup();
    vi.resetAllMocks();
    f.notFound.mockImplementation(() => { throw Error('synthetic notFound'); });
    f.permitted.mockReturnValue(true);
    f.readWorkspace.mockResolvedValue(workspace);
    f.versions.mockResolvedValue(result);
  });

  it('retains native control names, bounds, values and JST query in the shared fields', async () => {
    await renderRoute(q);
    const from = screen.getByLabelText(/対象開始日/) as HTMLInputElement;
    const until = screen.getByLabelText(/対象終了日（前日まで）/) as HTMLInputElement;
    const asOf = screen.getByLabelText(/確認記録の対象日時/) as HTMLInputElement;
    expect(from.type).toBe('date');
    expect(until.type).toBe('date');
    expect(asOf.type).toBe('datetime-local');
    for (const date of [from, until]) {
      expect(date.required).toBe(true);
      expect(date.min).toBe(result.scopeFrom);
      expect(date.max).toBe(result.scopeUntil);
    }
    expect(asOf.required).toBe(false);
    expect(screen.getByText('当時の確認記録を調べる日時（日本時間・任意）')).toBeTruthy();
    expect(from.value).toBe(q.from);
    expect(until.value).toBe(q.until);
    expect(asOf.value).toBe(q.asOf);
    const form = from.form!;
    expect(form.getAttribute('action')).toBe(RULE_HISTORY_PATH);
    expect(form.method).toBe('get');
    expect(Object.fromEntries(new FormData(form))).toEqual(q);
    fireEvent.change(asOf, { target: { value: '' } });
    expect(new FormData(form).get('asOf')).toBe('');
    expect(f.versions).toHaveBeenCalledTimes(2);
    expect(f.versions).toHaveBeenCalledWith(workspace.organizationId, {
      grantVersion: 4, from: q.from, until: q.until, asOf: result.asOf, after: null,
    });
    expect(screen.getByText(/単一の採用版を確認できません/)).toBeTruthy();
    expect(screen.getByRole('button', { name: '対象期間の版を確認する' }).className).toContain('MuiButton-outlinedSecondary');
  });

  it('does not read a disabled or invalid period or admit an out-of-scope response', async () => {
    f.permitted.mockReturnValue(false);
    await expect(renderRoute(q)).rejects.toThrow('synthetic notFound');
    expect(f.readWorkspace).not.toHaveBeenCalled();
    f.permitted.mockReturnValue(true);
    await expect(renderRoute({ ...q, until: '2026-06-01' })).rejects.toThrow('synthetic notFound');
    expect(f.versions).not.toHaveBeenCalled();
    await expect(renderRoute({ ...q, from: '2026-06-01' })).rejects.toThrow('synthetic notFound');
  });
});

describe('rule history list and version navigation', () => {
  const version = {
    version: 17, previousVersion: 16, publishedHead: false, current: false, selectedAtAsOf: true,
    effectiveFrom: q.from, effectiveUntil: q.until, confirmedAt: '2026-07-01T00:00:00Z',
  };
  const summary = {
    regime: 'ordinary', weekStartsOn: 1, dailyLimitSeconds: 28800, weeklyLimitSeconds: 144000,
    nightWindow: { startSecond: 79200, endSecond: 18000 }, monthlyOvertimePeriod: { startDay: 1 },
    crossWeekAllocation: 'unresolved', payrollBoundaryAllocation: 'unresolved',
  };
  const detail = {
    ...version, selectedAtAsOf: false, summary, special44Applicable: false,
    registeredAt: '2026-06-20T04:45:00.123456Z', proposedAt: '2026-06-20T04:45:00.123457Z',
    confirmedAt: '2026-07-01T00:00:00.000000Z',
    workerLabel: result.workerLabel, officeLabel: result.officeLabel, expiresAt: result.expiresAt,
    origins: Object.fromEntries([...Object.keys(summary), 'special44Applicable'].map(key =>
      [key, [{ layer: 'organization', rank: null, from: q.from, until: q.until }]])),
  };
  const back = '同じ照会条件で規則版一覧に戻る';
  const href = (name: string) => screen.getByRole('link', { name }).getAttribute('href');
  beforeEach(() => {
    cleanup();
    vi.resetAllMocks();
    f.notFound.mockImplementation(() => { throw Error('synthetic notFound'); });
    f.permitted.mockReturnValue(true);
    f.readWorkspace.mockResolvedValue(workspace);
    f.versions.mockResolvedValue({ ...result, state: 'applied', versions: [version] });
    f.version.mockResolvedValue(detail);
  });

  it.each([
    { registeredAt: '2026-06-20T04:45:00.123458Z' },
    { proposedAt: '2026-07-01T00:00:00.000001Z' },
    { registeredAt: undefined },
    { origins: { ...detail.origins, weekStartsOn: [{ layer: 'staff', rank: null, from: '2026-07-02', until: q.until }] } },
  ])('refuses incomplete, reversed or out-of-scope evidence %#', async patch => {
    f.version.mockResolvedValue({ ...detail, ...patch });
    await expect(renderRoute({ grant: '4', version: '17' })).rejects.toThrow('synthetic notFound');
  });

  it('preserves JST and cursor for a round trip but resets both for the current period lookup', async () => {
    const filters = { ...q, after: '24' };
    const list = RULE_HISTORY_PATH + '?' + new URLSearchParams(filters);
    const first = { ...result, next: 24, versions: Array.from({ length: 20 }, (_, i) => ({
      ...version, version: 43 - i, previousVersion: 42 - i, selectedAtAsOf: false,
    })) };
    f.versions.mockResolvedValueOnce(first).mockResolvedValueOnce(first);
    await renderRoute(q);
    const params = (link: string) => Object.fromEntries(new URL(link, 'https://example.invalid').searchParams);
    const next = href('次の版へ');
    expect(next).toBe(list);
    cleanup();
    await renderRoute({ ...params(next!), returnTo: 'https://example.invalid' });
    expect(href('同じ対象期間の現在の採用状態を確認する')).toBe(
      RULE_HISTORY_PATH + '?grant=4&from=2026-07-01&until=2026-08-01');
    const link = href('版 17 の確認内容を開く');
    expect(link).toBe(list + '&version=17');
    cleanup();
    await renderRoute(params(link!));
    expect([...document.querySelectorAll('time')].map(t => t.dateTime))
      .toEqual([detail.registeredAt, detail.proposedAt, detail.confirmedAt]);
    const backLink = href(back);
    expect(backLink).toBe(list);
    expect(screen.getByText('過去の確定記録です。現在の採用版ではありません。')).toBeTruthy();
    expect(screen.queryByText(/指定日時の採用候補/)).toBeNull();
    expect(f.version).toHaveBeenCalledWith(workspace.organizationId, 4, 17);
    expect(f.versions).toHaveBeenCalledTimes(4);
    cleanup();
    await renderRoute(params(backLink!));
    expect(href('版 17 の確認内容を開く')).toBe(link);
    expect(f.versions).toHaveBeenLastCalledWith(workspace.organizationId, {
      grantVersion: 4, from: q.from, until: q.until, asOf: result.asOf, after: 24,
    });
    cleanup();
    f.versions.mockResolvedValue(null);
    await expect(renderRoute(params(backLink!))).rejects.toThrow('synthetic notFound');
  });

  it('keeps direct version lookup independent of optional filters and denies revoked detail', async () => {
    const queries: Record<string, string>[] = [{ grant: '4', version: '17' }, { ...q, version: '17', after: '-1' }];
    for (const params of queries) {
      await renderRoute(params);
      expect(screen.queryByRole('link', { name: back })).toBeNull();
      expect(screen.getByText(/過去の確定記録です/)).toBeTruthy();
      cleanup();
    }
    f.version.mockResolvedValue(null);
    await expect(renderRoute({ ...q, version: '17' })).rejects.toThrow('synthetic notFound');
    expect(f.versions).not.toHaveBeenCalled();
  });
});
