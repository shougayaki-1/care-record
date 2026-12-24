// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import OwnVisitGapComparisonPage from './page';

const doubles = vi.hoisted(() => ({
  permitted: vi.fn(), readAdmission: vi.fn(), readDay: vi.fn(), readWorkspace: vi.fn(),
  notFound: vi.fn(() => { throw new Error('not-found'); }),
}));
vi.mock('next/navigation', () => ({ notFound: doubles.notFound }));
vi.mock('@/features/attendance-v2/access/runtimeSwitch', () => ({ isAttendanceV2RuntimePermitted: doubles.permitted }));
vi.mock('./ownVisitReferencePorts', () => ({ ownVisitReferencePorts: doubles }));

const organizationId = '00000000-0000-4000-8000-000000000001';
const actorId = '00000000-0000-4000-8000-000000000002';
const sessionId = 'synthetic-session';
const workspace = { actorId, organizationId, sessionId };
const date = '2028-02-29';
const query = { month: '2028-02', date };
const admitted = { month: query.month, modeVersion: 2, grantVersion: 3 };
const valid = { status: 'observed', workDate: date, incomplete: false, intervals: [[32400, 36000], [35100, 36900], [38100, 39600]] };
const route = (params: Record<string, string | string[] | undefined> = query) =>
  OwnVisitGapComparisonPage({ searchParams: Promise.resolve(params) });
beforeEach(() => {
  vi.resetAllMocks();
  doubles.notFound.mockImplementation(() => { throw new Error('not-found'); });
  doubles.permitted.mockReturnValue(true);
  doubles.readAdmission.mockResolvedValue(admitted);
  doubles.readDay.mockResolvedValue(valid);
  doubles.readWorkspace.mockResolvedValue(workspace);
});
afterEach(cleanup);

describe('own visit reference page', () => {
  it('rejects OFF, forged identities and invalid or duplicate dates before any data work', async () => {
    doubles.permitted.mockReturnValueOnce(false);
    await expect(OwnVisitGapComparisonPage({ get searchParams(): never { throw new Error('parsed while OFF'); } }))
      .rejects.toThrow('not-found');
    for (const params of [{ ...query, organizationId }, { ...query, actorId }, { ...query, staffId: actorId },
      { ...query, month: ['2028-02', '2028-03'] }, { ...query, date: ['2028-02-28', date] }, { ...query, date: '2028-02-30' },
      { ...query, date: '2028-03-01' }, { date }, { month: '9999-12' },
      { month: '2027-02', date: '2027-02-29' }]) await expect(route(params)).rejects.toThrow('not-found');
    expect(doubles.readWorkspace).not.toHaveBeenCalled();
    expect(doubles.readAdmission).not.toHaveBeenCalled();
    expect(doubles.readDay).not.toHaveBeenCalled();
  });

  it('needs both a bound browser session and the precise current month authority', async () => {
    doubles.readWorkspace.mockResolvedValueOnce({ ...workspace, sessionId: '' });
    await expect(route()).rejects.toThrow('not-found');
    for (const gate of [null, { ...admitted, month: '2028-03' }, { ...admitted, grantVersion: 0 },
      { ...admitted, projection: 'comparison' }, { ...admitted, grantVersion: Number.MAX_SAFE_INTEGER + 1 }]) {
      doubles.readAdmission.mockResolvedValueOnce(gate);
      await expect(route()).rejects.toThrow('not-found');
    }
    expect(doubles.readDay).not.toHaveBeenCalled();
  });

  it('admits a date selector for the permitted month without scanning any report', async () => {
    render(await route({}));
    expect(screen.getByText('2028年2月の勤務日')).toBeTruthy();
    expect(screen.getByLabelText(/^勤務日（日本時間）/).getAttribute('max')).toBe(date);
    expect(screen.getByRole('button', { name: 'この日の記録を照合' })).toBeTruthy();
    expect(doubles.readDay).not.toHaveBeenCalled();
    expect(doubles.readAdmission.mock.calls).toEqual([[organizationId, undefined], [organizationId, '2028-02-01']]);
  });

  it('renders pinned approved visit spans, observed overlap and unclassified gaps without private identifiers', async () => {
    render(await route());
    expect(screen.getByRole('heading', { name: '提供記録の時間帯を照合' })).toBeTruthy();
    expect(screen.getByText('09:45〜10:00（15分）')).toBeTruthy();
    expect(screen.getByText('10:15〜10:35（20分）')).toBeTruthy();
    expect(screen.getByText('重複を除いた提供記録の時間（参考）：1時間40分')).toBeTruthy();
    expect(screen.getByRole('link', { name: '自分の実働に戻る' }).getAttribute('href'))
      .toBe('/app/attendance-v2/me/actuals?month=2028-02&date=2028-02-29');
    expect(screen.getByText(/勤務全体・実働・休憩・移動・給与は確定しません/)).toBeTruthy();
    expect(document.body.innerHTML).not.toContain(organizationId);
    expect(document.body.innerHTML).not.toContain(actorId);
    expect(document.body.innerHTML).not.toContain(sessionId);
    expect(doubles.readDay).toHaveBeenCalledExactlyOnceWith({
      p_organization_id: organizationId, p_work_date: date, p_mode_version: 2, p_grant_version: 3,
    });
  });

  it('shows missing evidence as held, distinct from an observed day with no visible spans', async () => {
    doubles.readDay.mockRejectedValueOnce(new Error('private backend detail'));
    const root = render(await route());
    expect(screen.getByText('この日は照合できません')).toBeTruthy();
    expect(screen.getByText(/表示前に根拠が変わりました/)).toBeTruthy();
    expect(document.body.innerHTML).not.toContain('private backend detail');
    expect(screen.queryByText('表示できる提供時間帯はありません')).toBeNull();

    doubles.readDay.mockResolvedValueOnce({ ...valid, intervals: [] });
    root.rerender(await route());
    expect(screen.getByText('表示できる提供時間帯はありません')).toBeTruthy();
    expect(screen.getByText(/実働0時間ではありません/)).toBeTruthy();
    expect(screen.queryByText(/重複を除いた提供記録の時間/)).toBeNull();

    doubles.readDay.mockResolvedValueOnce({ ...valid, incomplete: true });
    root.rerender(await route());
    expect(screen.getByText('09:45〜10:00（15分）')).toBeTruthy();
    expect(screen.queryByText('10:15〜10:35（20分）')).toBeNull();
    expect(screen.getByText(/記録間隔の表示は保留/)).toBeTruthy();
  });

  it('never shows a reply after a workspace, session, runtime or grant change', async () => {
    doubles.readWorkspace.mockResolvedValueOnce(workspace).mockResolvedValueOnce({ ...workspace, sessionId: 'changed' });
    await expect(route()).rejects.toThrow('not-found');
    expect(doubles.readDay).not.toHaveBeenCalled();
    for (const latest of [{ ...admitted, grantVersion: 4 }, { ...admitted, modeVersion: 3 }, null]) {
      doubles.readAdmission.mockResolvedValueOnce(admitted).mockResolvedValueOnce(latest);
      await expect(route()).rejects.toThrow('not-found');
    }
    doubles.readWorkspace.mockResolvedValueOnce(workspace).mockResolvedValueOnce(workspace)
      .mockResolvedValueOnce({ ...workspace, organizationId: actorId });
    await expect(route()).rejects.toThrow('not-found');
    doubles.readDay.mockImplementationOnce(async () => {
      doubles.permitted.mockReturnValue(false);
      return valid;
    });
    await expect(route()).rejects.toThrow('not-found');
  });
});
