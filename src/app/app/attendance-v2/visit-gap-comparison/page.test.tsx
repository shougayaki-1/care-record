// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import OwnVisitGapComparisonPage from './page';

const doubles = vi.hoisted(() => ({
  permitted: vi.fn(), readAdmission: vi.fn(), readDay: vi.fn(), readConfirmedDuty: vi.fn(), readWorkspace: vi.fn(),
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
    expect(screen.getByRole('link', { name: '同じ月の訪問勤務を照合' }).getAttribute('href'))
      .toBe('/app/attendance-v2/visit-gap-comparison/month?month=2028-02');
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

  it('counts each observed overlap once and never labels missing information as break time', async () => {
    // 08–13 / 11–16 is eight hours of documented coverage and two hours of overlap (not ten hours of work).
    // One more three-way overlap in that range must not add minutes. Adjacent rows share no time.
    const intervals = [[28800, 46800], [39600, 57600], [39600, 39660], [58800, 59400],
      [59400, 60000], [60000, 60601], [60300, 60601], [66001, 66601]];
    doubles.readDay.mockResolvedValue({ ...valid, intervals });
    const root = render(await route());
    expect(screen.getByRole('heading', { name: '提供記録が重なる時間帯：2区間・計2時間5分1秒' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: '表示した記録の間隔（未分類）：2区間・計1時間50分' })).toBeTruthy();
    expect(screen.getByText('重複を除いた提供記録の時間（参考）：8時間40分1秒')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: '同日の確認済み勤務との比較' })).toBeNull();
    doubles.readDay.mockResolvedValue({ ...valid, intervals, incomplete: true });
    root.rerender(await route());
    expect(screen.getByRole('heading', { name: /重なる時間帯.*計2時間5分1秒/ })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: /記録の間隔/ })).toBeNull();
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

describe('#290 same-day work comparison', () => {
  const day = '2026-01-20';
  const params = { month: day.slice(0, 7), date: day };
  const reference = { ...valid, workDate: day, intervals: [[32400, 36000], [35100, 36900]] };
  const source = {
    status: 'observed', revisionPin: 'a'.repeat(64),
    intervals: reference.intervals.map(([startSecond, endSecond]) => ({ startSecond, endSecond })),
  };
  const current = {
    id: 'a0000000-0000-4000-8000-000000000001', status: 'confirmed', kind: 'work', revision: 3,
    complete: true, sourcePin: source.revisionPin, eligibleForConfirmation: false, reviewReason: null,
    intervals: [
      { kind: 'work', category: 'service', startSecond: 32400, endSecond: 36900 },
      { kind: 'break', category: 'break', startSecond: 36900, endSecond: 37500 },
      { kind: 'work', category: 'internal', startSecond: 37500, endSecond: 38401 },
    ],
  };
  const duty = {
    status: 'ready', workDate: day, modeVersion: admitted.modeVersion, viewGrant: 5,
    submitGrant: null, current, previousConfirmed: null, source,
  };
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-01-20T15:00:00Z'));
    doubles.readAdmission.mockResolvedValue({ ...admitted, month: params.month });
    doubles.readDay.mockResolvedValue(reference);
    doubles.readConfirmedDuty.mockResolvedValue(duty);
  });
  afterEach(() => vi.useRealTimers());

  const pending = { ...duty, previousConfirmed: current,
    current: { ...current, id: 'a0000000-0000-4000-8000-000000000002', revision: 4, status: 'pending', eligibleForConfirmation: true } };

  it.each([null, 7])('shows a stable pending revision without comparing either version (submit grant %s)', async submitGrant => {
    doubles.readConfirmedDuty.mockResolvedValue({ ...pending, submitGrant });
    render(await route(params));
    expect(screen.getByText(/独立確認待ち/)).toBeTruthy();
    expect(screen.queryByText('同日の確認済み勤務との比較')).toBeNull();
    expect(screen.queryByText(/10:25〜10:40:01/)).toBeNull();
    expect(screen.queryByRole('link', { name: /訪問勤務を申告する/ })).toBeNull();
    const link = screen.queryByRole('link', { name: day + ' の申告内容を確認する' });
    if (submitGrant === null) expect(link).toBeNull();
    else expect(link?.getAttribute('href')).toBe('/app/attendance-v2/me/visit-duty?date=' + day);
    expect(document.body.innerHTML).not.toContain(pending.current.id);
    expect(document.body.innerHTML).not.toContain(source.revisionPin);
  });

  it('withholds pending guidance on incompatible evidence or a changed second observation', async () => {
    for (const snapshot of [
      { ...pending, current: { ...pending.current, eligibleForConfirmation: false } },
      { ...pending, current: { ...pending.current, sourcePin: 'b'.repeat(64) } },
      { ...pending, source: { ...source, status: 'partial' } },
      { ...pending, source: { ...source, intervals: source.intervals.slice(1) } },
      pending,
    ]) {
      doubles.readConfirmedDuty.mockResolvedValueOnce({ ...snapshot, submitGrant: 7 })
        .mockResolvedValue({ ...snapshot, submitGrant: snapshot === pending ? null : 7 });
      render(await route(params));
      expect(screen.queryByText(/独立確認待ち/)).toBeNull();
      expect(screen.queryByRole('link', { name: /申告内容を確認する/ })).toBeNull();
      expect(screen.queryByText('同日の確認済み勤務との比較')).toBeNull();
      cleanup();
    }
  });

  it('counts overlapping visits once and excludes actual breaks without exposing internal evidence', async () => {
    render(await route(params));
    expect(screen.getByText('休憩を除いた勤務時間：1時間30分1秒')).toBeTruthy();
    expect(screen.getByText('提供記録の時間帯以外の勤務：0時間15分1秒')).toBeTruthy();
    expect(screen.getByText('10:25〜10:40:01（15分1秒） 内勤')).toBeTruthy();
    expect(doubles.readConfirmedDuty.mock.calls).toEqual(Array(2).fill([{ p_organization_id: organizationId, p_work_date: day }]));
    for (const token of [current.id, current.sourcePin, organizationId, actorId, sessionId]) {
      expect(document.body.innerHTML).not.toContain(token);
    }
  });

  it('splits confirmed work around overlapping visits without inventing a category', async () => {
    doubles.readConfirmedDuty.mockResolvedValue({
      ...duty, current: { ...current, intervals: [
        { ...current.intervals[2], startSecond: 31800, endSecond: 37800 },
        { ...current.intervals[2], category: 'travel', startSecond: 37800, endSecond: 38400 },
      ] },
    });
    render(await route(params));
    expect(screen.getByText('08:50〜09:00（10分） 内勤')).toBeTruthy();
    expect(screen.getByText('10:15〜10:30（15分） 内勤')).toBeTruthy();
    expect(screen.getByText('10:30〜10:40（10分） 業務としての移動')).toBeTruthy();
    expect(screen.getByText('提供記録の時間帯以外の勤務：0時間35分')).toBeTruthy();
  });

  it('shows the confirmed classifications between visits, splitting a work interval and keeping breaks separate', async () => {
    const visits = [[32400, 36000], [34200, 35100], [37800, 39600], [40200, 41400]];
    doubles.readDay.mockResolvedValue({ ...reference, intervals: visits });
    doubles.readConfirmedDuty.mockResolvedValue({
      ...duty, source: { ...source, intervals: visits.map(([startSecond, endSecond]) => ({ startSecond, endSecond })) },
      current: { ...current, intervals: [
        { kind: 'work', category: 'internal', startSecond: 31800, endSecond: 36301 },
        { kind: 'break', category: 'break', startSecond: 36301, endSecond: 36901 },
        { kind: 'work', category: 'travel', startSecond: 36901, endSecond: 37800 },
        { kind: 'work', category: 'service', startSecond: 37800, endSecond: 39600 },
        { kind: 'break', category: 'break', startSecond: 39600, endSecond: 40200 },
        { kind: 'work', category: 'service', startSecond: 40200, endSecond: 41400 },
      ] },
    });
    render(await route(params));
    expect(screen.getByText('訪問間の2区間の合計：勤務 0時間20分 ／ 休憩 0時間20分')).toBeTruthy();
    expect(screen.getByText('勤務 0時間20分 ／ 休憩 0時間10分')).toBeTruthy();
    expect(screen.getByText('勤務 0時間0分 ／ 休憩 0時間10分')).toBeTruthy();
    expect(screen.getByText('08:50〜09:00（10分） 内勤')).toBeTruthy();
    expect(screen.getByText('10:00〜10:05:01（5分1秒） 内勤')).toBeTruthy();
    expect(screen.getByText('10:05:01〜10:15:01（10分） 休憩（業務から解放された時間）')).toBeTruthy();
    expect(screen.getByText('10:15:01〜10:30（14分59秒） 業務としての移動')).toBeTruthy();
    expect(screen.getByText('内勤：0時間15分1秒')).toBeTruthy();
    expect(screen.getByText('業務としての移動：0時間14分59秒')).toBeTruthy();
    expect(screen.queryByText(/^休憩.*：0時間/)).toBeNull();
    expect(screen.getByText('提供記録の時間帯以外の勤務：0時間30分')).toBeTruthy();
    expect(doubles.readConfirmedDuty).toHaveBeenCalledTimes(2);
  });

  it('shows a break-only gap without inventing extra work or carrying over an old approval', async () => {
    const intervals = [[32400, 36000], [36600, 37800]];
    const observed = { ...source, intervals: intervals.map(([startSecond, endSecond]) => ({ startSecond, endSecond })) };
    const confirmed = { ...current, intervals: [
      { ...current.intervals[0], endSecond: 36000 },
      { ...current.intervals[1], startSecond: 36000, endSecond: 36600 },
      { ...current.intervals[0], startSecond: 36600, endSecond: 37800 },
    ] };
    doubles.readDay.mockResolvedValue({ ...reference, intervals });
    doubles.readConfirmedDuty.mockResolvedValue({ ...duty, source: observed, current: confirmed, submitGrant: 7 });
    render(await route(params));
    expect(screen.getByText('勤務 0時間0分 ／ 休憩 0時間10分')).toBeTruthy();
    expect(screen.queryByText('差の理由を確認')).toBeNull();
    expect(screen.queryByText(/区間の合計：勤務/)).toBeNull();
    cleanup();
    doubles.readConfirmedDuty.mockResolvedValue({ ...pending, source: observed, previousConfirmed: confirmed,
      current: { ...pending.current, intervals: confirmed.intervals } });
    render(await route(params));
    expect(screen.getByText(/独立確認待ち/)).toBeTruthy();
    expect(screen.queryByText(/訪問間の確認済み勤務|業務から解放された時間/)).toBeNull();
  });

  it('X02 shows an explicitly confirmed extra 15 minutes without deciding the reason', async () => {
    doubles.readDay.mockResolvedValue({ ...reference, intervals: [[32400, 36000]] });
    doubles.readConfirmedDuty.mockResolvedValue({
      ...duty, source: { ...source, intervals: source.intervals.slice(0, 1) },
      current: { ...current, intervals: [
        { ...current.intervals[0], endSecond: 36000 },
        { ...current.intervals[2], startSecond: 36000, endSecond: 36900 },
      ] },
    });
    render(await route(params));
    expect(screen.getByText('休憩を除いた勤務時間：1時間15分')).toBeTruthy();
    expect(screen.getByText('提供記録の時間帯以外の勤務：0時間15分')).toBeTruthy();
    expect(screen.getByText(/請求の対象、事業所の負担は判断できません/)).toBeTruthy();
  });

  it('offers the same-day existing declaration route only with a stable independent submit grant and a difference', async () => {
    doubles.readConfirmedDuty.mockResolvedValue({ ...duty, submitGrant: 7 });
    render(await route(params));
    const link = screen.getByRole('link', { name: 'この日の勤務申告を開く' });
    expect(link.getAttribute('href')).toBe('/app/attendance-v2/me/visit-duty?date=' + day);
    expect(screen.getByText('差の理由を確認')).toBeTruthy();
    expect(screen.getByText(/この画面からは訂正申請を作成しません/)).toBeTruthy();
    expect(doubles.readConfirmedDuty).toHaveBeenCalledTimes(2);
    cleanup();
    doubles.readConfirmedDuty.mockResolvedValue(duty);
    render(await route(params));
    expect(screen.getByText('差の理由を確認')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'この日の勤務申告を開く' })).toBeNull();
    cleanup();
    doubles.readConfirmedDuty.mockResolvedValueOnce({ ...duty, submitGrant: 7 }).mockResolvedValueOnce(duty);
    render(await route(params));
    expect(screen.queryByRole('link', { name: 'この日の勤務申告を開く' })).toBeNull();
    expect(screen.queryByText('差の理由を確認')).toBeNull();
    cleanup();
    doubles.readConfirmedDuty.mockResolvedValue({
      ...duty, submitGrant: 7, current: { ...current, intervals: [current.intervals[0]] },
    });
    render(await route(params));
    expect(screen.getByText('提供記録の時間帯以外の勤務：0時間0分')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'この日の勤務申告を開く' })).toBeNull();
  });

  const unsubmitted = { ...duty, current: null, submitGrant: 7 };
  it('keeps adjacent navigation and declaration links bound to the displayed, authorized day', async () => {
    doubles.readConfirmedDuty.mockResolvedValue(unsubmitted);
    render(await route(params));
    const previous = () => screen.queryByRole('link', { name: '前日の記録を照合' });
    const declare = () => screen.queryByRole('link', { name: day + ' の訪問勤務を申告する' });
    expect(previous()?.getAttribute('href')).toBe('/app/attendance-v2/visit-gap-comparison?month=2026-01&date=2026-01-19');
    expect(screen.getByRole('link', { name: '翌日の記録を照合' }).getAttribute('href')).toContain('date=2026-01-21');
    fireEvent.change(screen.getByLabelText(/^勤務日（日本時間）/), { target: { value: '2026-01-25' } });
    expect(declare()).toBeNull();
    expect(previous()).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: day + ' の表示に戻す' }));
    expect(declare()?.getAttribute('href')).toContain('date=' + day);
    expect(doubles.readConfirmedDuty).toHaveBeenCalledTimes(2);
  });

  it('opens the exact past day only after two consistent reads independently admit a first declaration', async () => {
    doubles.readConfirmedDuty.mockResolvedValue(unsubmitted);
    render(await route(params));
    const link = screen.getByRole('link', { name: day + ' の訪問勤務を申告する' });
    expect(link.getAttribute('href')).toBe('/app/attendance-v2/me/visit-duty?date=' + day);
    expect(screen.getByText(/勤務なしや差分ゼロを意味しません/)).toBeTruthy();
    expect(screen.queryByText('同日の確認済み勤務との比較')).toBeNull();
    expect(doubles.readConfirmedDuty.mock.calls).toEqual(Array(2).fill([{ p_organization_id: organizationId, p_work_date: day }]));
    for (const token of [source.revisionPin, organizationId, actorId, sessionId]) {
      expect(document.body.innerHTML).not.toContain(token);
    }
  });

  it('never offers an initial declaration on a missing, partial, conflicting, existing or changed observation', async () => {
    for (const invalid of [
      null, { status: 'held' }, { ...unsubmitted, submitGrant: null },
      { ...unsubmitted, workDate: '2026-01-19' }, { ...unsubmitted, modeVersion: 3 },
      { ...unsubmitted, previousConfirmed: current },
      { ...unsubmitted, current: { ...current, status: 'pending' } },
      { ...unsubmitted, current: { ...current, status: 'stale' } },
      { ...unsubmitted, source: { ...source, status: 'partial' } },
      { ...unsubmitted, source: { ...source, intervals: source.intervals.slice(0, 1) } },
    ]) {
      doubles.readConfirmedDuty.mockResolvedValue(invalid);
      render(await route(params));
      expect(screen.queryByRole('link', { name: /訪問勤務を申告する/ })).toBeNull();
      expect(screen.queryByText(/まだ申告されていません/)).toBeNull();
      cleanup();
    }
    for (const changed of [
      { ...unsubmitted, submitGrant: 8 }, { ...unsubmitted, viewGrant: 6 }, duty,
      { ...unsubmitted, source: { ...source, revisionPin: 'b'.repeat(64) } },
    ]) {
      doubles.readConfirmedDuty.mockResolvedValueOnce(unsubmitted).mockResolvedValueOnce(changed);
      render(await route(params));
      expect(screen.queryByRole('link', { name: /訪問勤務を申告する/ })).toBeNull();
      expect(screen.getByText(/確認済み勤務との比較はできていません/)).toBeTruthy();
      cleanup();
    }
  });

  const returned = { ...duty, submitGrant: 7, current: { ...current, status: 'returned', reviewReason: 'incomplete', complete: false },
    previousConfirmed: { ...current, revision: 2, id: 'a0000000-0000-4000-8000-000000000003' } };
  it('opens a returned day without counting it or using the previous approval', async () => {
    doubles.readConfirmedDuty.mockResolvedValue(returned);
    render(await route(params));
    expect(screen.getByRole('link', { name: day + ' の差し戻し理由を確認して訂正する' }).getAttribute('href'))
      .toBe('/app/attendance-v2/me/visit-duty?date=' + day);
    expect(doubles.readConfirmedDuty).toHaveBeenCalledTimes(2);
    expect(screen.queryByText(/まだ申告されていません|同日の確認済み勤務との比較|10:25〜10:40:01/)).toBeNull();
    for (const token of [current.id, returned.previousConfirmed.id, source.revisionPin, organizationId, actorId, sessionId]) {
      expect(document.body.innerHTML).not.toContain(token);
    }
  });

  it('withholds corrections on incompatible evidence or a changed second read', async () => {
    for (const invalid of [
      { ...returned, submitGrant: null }, { ...returned, source: { ...source, status: 'partial' } },
      { ...returned, source: { ...source, intervals: source.intervals.slice(0, 1) } },
      { ...returned, current: { ...returned.current, sourcePin: 'b'.repeat(64) } },
      { ...returned, current: { ...returned.current, reviewReason: 'source-changed' } },
      { ...returned, current: { ...returned.current, reviewReason: null } },
    ]) {
      doubles.readConfirmedDuty.mockResolvedValue(invalid);
      render(await route(params));
      expect(screen.queryByText(/差し戻し/)).toBeNull();
      cleanup();
    }
    for (const changed of [null, { ...returned, submitGrant: null }, { ...returned, viewGrant: 9 },
      { ...returned, current: { ...returned.current, revision: 4 } }, duty]) {
      doubles.readConfirmedDuty.mockResolvedValueOnce(returned).mockResolvedValueOnce(changed);
      render(await route(params));
      expect(screen.queryByText(/差し戻し|同日の確認済み勤務との比較/)).toBeNull();
      cleanup();
    }
  });

  it.each([unsubmitted, returned])('rejects changed month authority or session after the final actionable observation %#', async (snapshot) => {
    doubles.readConfirmedDuty.mockResolvedValue(snapshot);
    doubles.readAdmission.mockResolvedValueOnce({ ...admitted, month: params.month })
      .mockResolvedValueOnce({ ...admitted, month: params.month, grantVersion: 12 });
    await expect(route(params)).rejects.toThrow('not-found');
    doubles.readConfirmedDuty.mockResolvedValueOnce(snapshot).mockImplementationOnce(async () => {
      doubles.readWorkspace.mockResolvedValueOnce({ ...workspace, sessionId: 'replacement' });
      return snapshot;
    });
    await expect(route(params)).rejects.toThrow('not-found');
  });

  it('skips incomplete, empty and current-day references', async () => {
    for (const value of [{ ...reference, incomplete: true }, { ...reference, intervals: [] }]) {
      doubles.readDay.mockResolvedValueOnce(value);
      await route(params);
    }
    vi.setSystemTime(new Date('2026-01-20T14:59:59Z'));
    await route(params);
    expect(doubles.readConfirmedDuty).not.toHaveBeenCalled();
  });

  it('does not substitute historical approvals, changed sources, conflicting work or a failed second read', async () => {
    for (const invalid of [
      { status: 'denied' }, { ...duty, workDate: '2026-01-19' }, { ...duty, modeVersion: 9 },
      { ...duty, source: { ...source, status: 'partial' } },
      { ...duty, source: { ...source, intervals: source.intervals.slice(0, 1) } },
      { ...duty, current: { ...current, sourcePin: 'b'.repeat(64) } },
      { ...duty, current: { ...current, status: 'pending' }, previousConfirmed: current },
      { ...duty, current: { ...current, intervals: current.intervals.slice(2) } },
    ]) {
      doubles.readConfirmedDuty.mockResolvedValueOnce(invalid);
      render(await route(params));
      expect(screen.queryByText('同日の確認済み勤務との比較')).toBeNull();
      expect(screen.getByText(/確認済み勤務との比較はできていません/)).toBeTruthy();
      expect(screen.queryByText(/10:25〜10:40:01/)).toBeNull();
      cleanup();
    }
    doubles.readConfirmedDuty.mockResolvedValueOnce(duty).mockResolvedValueOnce({ ...duty, viewGrant: 6 });
    render(await route(params));
    expect(screen.queryByText('同日の確認済み勤務との比較')).toBeNull();
    cleanup();
    doubles.readConfirmedDuty.mockResolvedValueOnce(duty).mockRejectedValueOnce(new Error('private failure'));
    render(await route(params));
    expect(screen.getByText(/承認が確認できた提供時間帯/)).toBeTruthy();
    expect(screen.queryByText('同日の確認済み勤務との比較')).toBeNull();
    expect(document.body.innerHTML).not.toContain('private failure');
  });

  it('rejects workspace changes and OFF during comparison', async () => {
    doubles.readConfirmedDuty.mockImplementationOnce(async () => {
      doubles.readWorkspace.mockResolvedValueOnce({ ...workspace, sessionId: 'different' });
      return duty;
    });
    await expect(route(params)).rejects.toThrow('not-found');
    expect(doubles.readConfirmedDuty).toHaveBeenCalledTimes(1);
    doubles.readWorkspace.mockResolvedValue(workspace);
    doubles.readConfirmedDuty.mockImplementationOnce(async () => {
      doubles.permitted.mockReturnValue(false);
      return duty;
    });
    await expect(route(params)).rejects.toThrow('not-found');
  });
});
