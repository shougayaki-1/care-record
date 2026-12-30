// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { SelfVerifiedActualsView } from './SelfVerifiedActualsView';
import { resolveSelfAttendanceMonth } from '../selfAttendanceMonth';
import { parseSelfVerifiedActuals, type SelfVerifiedDay } from '@/features/attendance-v2/self-actuals/selfVerifiedActuals';

afterEach(cleanup);

const month = resolveSelfAttendanceMonth('2026-12', new Date('2026-12-15T01:00:00Z'))!;
const dateAt = (day: number) => `2026-12-${String(day).padStart(2, '0')}`;
const snapshots: SelfVerifiedDay[] = [
  { date: dateAt(1), state: 'verified-work', seconds: 8 * 3600 },
  { date: dateAt(2), state: 'confirmed-nonwork', seconds: 0 },
  { date: dateAt(3), state: 'pending', seconds: 6 * 3600, previousApprovedSeconds: 7 * 3600 + 21 * 60 },
  { date: dateAt(4), state: 'remanded' },
  { date: dateAt(5), state: 'unknown', reason: 'visit-only', verifiedVisits: [[3300, 6000]] },
  { date: dateAt(6), state: 'unknown', reason: 'evidence-conflict' },
  { date: dateAt(7), state: 'unknown', reason: 'source-unconfirmed' },
  { date: dateAt(8), state: 'unknown', reason: 'source-not-connected' },
  { date: dateAt(9), state: 'unknown', reason: 'identity-unconfirmed' },
  { date: dateAt(10), state: 'unknown', reason: 'no-confirmed-evidence' },
  { date: dateAt(11), state: 'unknown', reason: 'recheck-required' },
];
const days: SelfVerifiedDay[] = Array.from({ length: 31 }, (_, i): SelfVerifiedDay =>
  snapshots[i] ?? (i < 15
    ? { date: dateAt(i + 1), state: 'unknown', reason: 'no-confirmed-evidence' }
    : { date: dateAt(i + 1), state: 'future' }));
const result = parseSelfVerifiedActuals({
  status: 'available', month: month.month, asOf: dateAt(15), selectedDate: dateAt(5), days,
}, { month: month.month, ...month.period, selectedDate: dateAt(5) })!;
const dayList = () => within(screen.getByRole('region', { name: '日別の確認状況' }));

describe('verified actuals day links', () => {
  it('identifies date and each status as one link without treating unknown work as zero', () => {
    expect(result).not.toBeNull();
    render(<SelfVerifiedActualsView month={month} result={result} />);
    const list = dayList();
    expect(list.getAllByRole('listitem')).toHaveLength(31);
    expect(list.getAllByRole('link')).toHaveLength(31);

    const expected: readonly [number, string][] = [
      [1, '承認済み実働：8時間0分'],
      [2, '非勤務確認済み：0時間'],
      [3, '承認待ち（本人の提出値）：6時間0分'],
      [4, '差戻し。承認済みの実働には含まれません。'],
      [5, '提供記録から、勤務全体の実働は確定できません。'],
      [6, '勤務と非勤務の根拠が一致せず、確認が必要です。'],
      [7, '事業所の勤務の出典を確認できません。'],
      [8, '選択された勤務の出典は未接続です。'],
      [9, 'この日の在籍や配属を確認できません。'],
      [10, '承認済みの実働・非勤務の根拠は確認できません。'],
      [11, '実働の根拠が更新されたか、再確認が必要です。'],
      [31, 'これからの日付'],
    ];
    for (const [day, state] of expected) {
      const link = list.getByRole('link', { name: `${dateAt(day)}の内訳：${state}` });
      expect(link.getAttribute('href')).toBe(`/app/attendance-v2/me/actuals?month=2026-12&date=${dateAt(day)}#verified-actuals-selected-title`);
      expect(link.querySelector('time')?.dateTime).toBe(dateAt(day));
      expect(link.textContent).toContain(state);
    }
    expect(list.queryByText(/7時間21分|00:55|01:40|過去の承認版/)).toBeNull();
    expect(screen.getByText(/確認できた日だけの小計：8時間0分/)).toBeTruthy();
    expect(screen.getByText(/承認待ち、過去の承認版/)).toBeTruthy();
    expect(screen.getByText('承認待ちの提出時間：6時間0分（1日）')).toBeTruthy();
    expect(screen.getByText('時間の承認率：算出できません')).toBeTruthy();
  });

  it('groups only observed review states and reclassifies dates on refresh', () => {
    const selectedDate = dateAt(4);
    const admitted = (rows: SelfVerifiedDay[]) => parseSelfVerifiedActuals({
      status: 'available', month: month.month, asOf: dateAt(15), selectedDate, days: rows,
    }, { month: month.month, ...month.period, selectedDate })!;
    const selectedDays = days.map(day => day.date === dateAt(5)
      ? { date: day.date, state: 'unknown' as const, reason: 'visit-only' as const } : day);
    const { rerender } = render(<SelfVerifiedActualsView month={month} result={admitted(selectedDays)} />);
    for (const [label, n] of [['承認待ち', 3], ['差戻し', 4]] as const) {
      const group = within(screen.getByRole('navigation', { name: label + 'の勤務日' }));
      expect(group.getByRole('heading').textContent).toBe(label + '（1日）');
      expect(group.getAllByRole('link')).toHaveLength(1);
      const link = group.getByRole('link', { name: dateAt(n) + 'の' + label + 'の内訳' });
      expect(link.getAttribute('href')).toBe('/app/attendance-v2/me/actuals?month=2026-12&date=' + dateAt(n) + '#verified-actuals-selected-title');
      expect(link.getAttribute('aria-current')).toBe(n === 4 ? 'true' : null);
    }
    const conflicts = within(screen.getByRole('navigation', { name: '勤務・非勤務の根拠が一致しない日' }));
    expect(conflicts.getAllByRole('link').map(link => link.textContent)).toEqual(['6日']);
    expect(conflicts.getByRole('link').getAttribute('href')).toBe('/app/attendance-v2/me/actuals?month=2026-12&date=2026-12-06#verified-actuals-selected-title');
    const rechecks = () => within(screen.getByRole('navigation', { name: '実働の根拠の再確認が必要な日' }));
    expect(rechecks().getAllByRole('link').map(link => link.textContent)).toEqual(['11日']);
    const updated = selectedDays.map(day => day.state === 'pending' || day.state === 'remanded'
      ? { date: day.date, state: 'unknown' as const, reason: 'recheck-required' as const } : day);
    rerender(<SelfVerifiedActualsView month={month} result={admitted(updated)} />);
    expect(screen.queryByRole('navigation', { name: /の勤務日$/ })).toBeNull();
    expect(rechecks().getAllByRole('link').map(link => link.textContent)).toEqual(['3日', '4日', '11日']);
    expect(rechecks().getByRole('link', { current: true }).textContent).toBe('4日');
    expect(screen.queryByRole('link', { name: /訂正/ })).toBeNull();
    expect(dayList().getAllByRole('link')).toHaveLength(31);
  });

  it('keeps only the chosen day current and does not add new action destinations', () => {
    render(<SelfVerifiedActualsView month={month} result={result} />);
    const links = dayList().getAllByRole('link');
    expect(links.filter(link => link.getAttribute('aria-current') === 'true')).toEqual([links[4]]);
    for (const [i, link] of links.entries()) {
      expect(link.getAttribute('href')).toBe(`/app/attendance-v2/me/actuals?month=2026-12&date=${dateAt(i + 1)}#verified-actuals-selected-title`);
    }
    expect(screen.getByRole('link', { name: '同じ月の勤務予定' }).getAttribute('href'))
      .toBe('/app/attendance-v2/current-schedule?month=2026-12');
    expect(screen.getByRole('link', { name: '提供記録の時間帯を照合' }).getAttribute('href'))
      .toBe('/app/attendance-v2/visit-gap-comparison?month=2026-12&date=2026-12-05');
  });
});

it('offers only the exact admitted visit day without changing totals or exposing the other day', () => {
  const link = () => screen.queryByRole('link', { name: 'この日の訪問勤務申告を開く' });
  const { rerender } = render(<SelfVerifiedActualsView month={month} result={result} visitDutyDate={dateAt(6)} />);
  expect(link()).toBeNull();
  rerender(<SelfVerifiedActualsView month={month} result={result} visitDutyDate={dateAt(5)} />);
  expect(link()?.getAttribute('href')).toBe('/app/attendance-v2/me/visit-duty?date=2026-12-05');
  expect(screen.getByText(/確認できた日だけの小計：8時間0分/)).toBeTruthy();
  rerender(<SelfVerifiedActualsView month={month} result={result} />);
  expect(link()).toBeNull();
  expect(screen.queryByText(/当日の申告を確認/)).toBeNull();
});

it('connects observed consecutive work to exactly the admitted month without turning unknown into days off', () => {
  const observed: SelfVerifiedDay[] = Array.from({ length: 31 }, (_, i) => {
    const date = dateAt(i + 1);
    if ([0, 1, 3, 4].includes(i)) return { date, state: 'verified-work', seconds: 3600 };
    if (i === 5) return { date, state: 'confirmed-nonwork', seconds: 0 };
    if (i >= 15) return { date, state: 'future' };
    return { date, state: 'unknown', reason: 'recheck-required', previousApprovedSeconds: 3600 };
  });
  const admitted = parseSelfVerifiedActuals({ status: 'available', month: month.month, asOf: dateAt(15), selectedDate: null, days: observed },
    { month: month.month, ...month.period, selectedDate: null })!;
  render(<SelfVerifiedActualsView month={month} result={admitted} />);
  const panel = within(screen.getByRole('region', { name: '連続して勤務が確認できた日' }));
  expect(panel.getByText('この表示範囲で最長：2日（確認済みの日だけ）')).toBeTruthy();
  expect(panel.getByText(/前：対象月外（未照合）、後：未確認の日/)).toBeTruthy();
  expect(panel.getByText(/後：非勤務確認済みの日/)).toBeTruthy();
  expect(panel.getByText(/未確認 10日、これからの日付 16日/)).toBeTruthy();
  expect(panel.getByText(/正式な連勤判定・36協定の上限は未評価/)).toBeTruthy();
  expect(panel.queryByRole('button')).toBeNull();
  expect(panel.queryByRole('link')).toBeNull();
});

it('shows neutral absence of observed work instead of claiming zero, except full confirmed nonwork', () => {
  const allNonwork: SelfVerifiedDay[] = Array.from({ length: 31 }, (_, i) => ({ date: dateAt(i + 1), state: 'confirmed-nonwork', seconds: 0 }));
  const whole = parseSelfVerifiedActuals({ status: 'available', month: month.month, asOf: '2027-01-01', selectedDate: null, days: allNonwork },
    { month: month.month, ...month.period, selectedDate: null })!;
  const partial = parseSelfVerifiedActuals({ status: 'available', month: month.month, asOf: '2027-01-01', selectedDate: null,
    days: [{ date: dateAt(1), state: 'unknown', reason: 'no-confirmed-evidence' }, ...allNonwork.slice(1)] },
    { month: month.month, ...month.period, selectedDate: null })!;
  const { rerender } = render(<SelfVerifiedActualsView month={month} result={partial} />);
  const panel = () => within(screen.getByRole('region', { name: '連続して勤務が確認できた日' }));
  expect(panel().getByText(/勤務日がまだ確認できません。勤務なしという意味ではありません/)).toBeTruthy();
  expect(panel().queryByText(/最長：0日/)).toBeNull();
  rerender(<SelfVerifiedActualsView month={month} result={whole} />);
  expect(panel().getByText(/すべて非勤務確認済み/)).toBeTruthy();
  expect(panel().getByText(/非勤務の確認は休暇取得や法定休日を証明しません/)).toBeTruthy();
});

it('re-reads the exact displayed month and selected day through a native GET without accessing a different worker', () => {
  const { rerender } = render(<SelfVerifiedActualsView month={month} result={result} />);
  const refresh = () => screen.getByRole('button', { name: 'この月を再読み込み' }).closest('form')!;
  expect(refresh().method).toBe('get');
  expect(refresh().getAttribute('action')).toBe('/app/attendance-v2/me/actuals');
  expect(Object.fromEntries(new FormData(refresh()))).toEqual({ month: '2026-12', date: '2026-12-05' });
  const unselected = parseSelfVerifiedActuals({ status: 'available', month: month.month, asOf: dateAt(15), selectedDate: null,
    days: days.map(day => day.state === 'unknown' && day.reason === 'visit-only' ? { date: day.date, state: day.state, reason: day.reason } : day) },
    { month: month.month, ...month.period, selectedDate: null })!;
  rerender(<SelfVerifiedActualsView month={month} result={unselected} />);
  expect(Object.fromEntries(new FormData(refresh()))).toEqual({ month: '2026-12' });
});

it('links only configured visit-source dates without inferring visits or declaration access from the month', () => {
  const monthly = (configured: number[]) => parseSelfVerifiedActuals({
    status: 'available', month: month.month, asOf: dateAt(15), selectedDate: null,
    days: days.map((day, index) => configured.includes(index + 1)
      ? { date: day.date, state: 'unknown', reason: 'visit-only' }
      : day.state === 'unknown' && day.reason === 'visit-only'
        ? { date: day.date, state: 'unknown', reason: 'source-unconfirmed' } : day),
  }, { month: month.month, ...month.period, selectedDate: null })!;
  const { rerender } = render(<SelfVerifiedActualsView month={month} result={monthly([5, 15])} />);
  expect(screen.getByRole('link', { name: '訪問勤務を月別に照合する' }).getAttribute('href'))
    .toBe('/app/attendance-v2/visit-gap-comparison/month?month=2026-12');
  const summary = screen.getByText('提供記録が出典の日（2日）から照合日を選ぶ');
  expect(summary.closest('details')?.open).toBe(false);
  fireEvent.click(summary);
  const nav = within(screen.getByRole('navigation', { name: '提供記録の照合日' }));
  expect(nav.getByText(/訪問の有無や未申告・未解決の日数は分かりません/)).toBeTruthy();
  expect(nav.getAllByRole('link').map(link => link.getAttribute('href'))).toEqual([
    '/app/attendance-v2/visit-gap-comparison?month=2026-12&date=2026-12-05',
    '/app/attendance-v2/visit-gap-comparison?month=2026-12&date=2026-12-15',
  ]);
  expect(screen.queryByRole('link', { name: 'この日の訪問勤務申告を開く' })).toBeNull();
  expect(screen.getByText(/確認できた日だけの小計：8時間0分/)).toBeTruthy();
  expect(dayList().getAllByRole('link')).toHaveLength(31);
  rerender(<SelfVerifiedActualsView month={month} result={monthly([])} />);
  expect(screen.queryByRole('link', { name: '訪問勤務を月別に照合する' })).toBeNull();
  expect(screen.queryByText(/から照合日を選ぶ/)).toBeNull();
  expect(screen.queryByRole('navigation', { name: '提供記録の照合日' })).toBeNull();
});

it('opens only unconfirmed days immediately around multi-day runs, once each, in the same admitted month', () => {
  const selectedDate = dateAt(6);
  const observed = days.map((day, i): SelfVerifiedDay => {
    if ([2, 3, 4, 5, 7, 8, 11, 14, 15].includes(i + 1)) return { date: day.date, state: 'verified-work', seconds: 3600 };
    if (i === 0) return { date: day.date, state: 'pending', seconds: 3600 };
    if (i === 8) return { date: day.date, state: 'confirmed-nonwork', seconds: 0 };
    return day;
  });
  const admitted = parseSelfVerifiedActuals({ status: 'available', month: month.month, asOf: dateAt(15), selectedDate, days: observed },
    { month: month.month, ...month.period, selectedDate })!;
  const { rerender } = render(<SelfVerifiedActualsView month={month} result={admitted} />);
  const nav = { name: '連続勤務の前後の未確認日' };
  const links = within(screen.getByRole('navigation', nav)).getAllByRole('link');
  expect(links.map(link => link.getAttribute('href'))).toEqual([1, 6, 13].map(n =>
    '/app/attendance-v2/me/actuals?month=2026-12&date=' + dateAt(n) + '#verified-actuals-selected-title'));
  expect(links[1].getAttribute('aria-current')).toBe('true');
  expect(links[1].getAttribute('aria-label')).toContain('根拠が一致せず');
  expect(document.getElementById('verified-actuals-selected-title')?.textContent).toContain(selectedDate);
  rerender(<SelfVerifiedActualsView month={month} result={result} />);
  expect(screen.queryByRole('navigation', nav)).toBeNull();
});

it.each([[1, [2]], [5, [4, 6]], [31, [30]], [null, []]] as const)(
  'navigates only within the admitted month from day %s', (day, neighbors) => {
    const selectedDate = day && dateAt(day);
    const rows = days.map(row => row.date === dateAt(5)
      ? { date: row.date, state: 'unknown' as const, reason: 'visit-only' as const } : row);
    const parsed = parseSelfVerifiedActuals({
      status: 'available', month: month.month, asOf: dateAt(15), selectedDate, days: rows,
    }, { month: month.month, ...month.period, selectedDate })!;
    render(<SelfVerifiedActualsView month={month} result={parsed} />);
    const nav = screen.queryByRole('navigation', { name: '前後の日の内訳' });
    if (!day) {
      expect(nav).toBeNull();
      return;
    }
    expect(within(nav!).getAllByRole('link').map(link => link.getAttribute('href'))).toEqual(
      neighbors.map(n => '/app/attendance-v2/me/actuals?month=2026-12&date=' + dateAt(n) + '#verified-actuals-selected-title'));
    expect(document.getElementById('verified-actuals-selected-title')?.textContent).toContain(selectedDate);
  },
);

it('skips other unknown reasons and keeps the selected month without wrapping', () => {
  const view = (day: number) => <SelfVerifiedActualsView month={month} result={{ ...result, selectedDate: dateAt(day) }} />;
  const { rerender } = render(view(12));
  const navigation = () => within(screen.getByRole('navigation', { name: '同じ理由で未確認の日の内訳' }));
  expect(navigation().getAllByRole('link').map(link => link.getAttribute('href'))).toEqual(
    [10, 13].map(day => `/app/attendance-v2/me/actuals?month=2026-12&date=${dateAt(day)}#verified-actuals-selected-title`),
  );
  rerender(view(15));
  expect(navigation().getByRole('link').getAttribute('aria-label')).toBe('前の同じ理由で未確認の日（2026-12-14）の内訳');
  rerender(view(11));
  expect(screen.queryByRole('navigation', { name: '同じ理由で未確認の日の内訳' })).toBeNull();
});

it('A18 uses only the current duration after reduction, remand, withdrawal and reapproval', () => {
  function show(row: SelfVerifiedDay) {
    const current = days.map((d,i): SelfVerifiedDay => i === 0 ? snapshots[0] : i === 1 ? row :
      i < 15 ? { date: d.date, state: 'confirmed-nonwork', seconds: 0 } : d);
    const value = parseSelfVerifiedActuals({ status: 'available', month: month.month, asOf: dateAt(15),
      selectedDate: dateAt(2), days: current }, { month: month.month, ...month.period, selectedDate: dateAt(2) });
    if (!value) throw Error('expected a verified month');
    return <SelfVerifiedActualsView month={month} result={value} />;
  }
  const date = dateAt(2);
  const previousApprovedSeconds = 36000;
  const { rerender } = render(show({ date, state: 'pending', seconds: 14400, previousApprovedSeconds }));
  expect(screen.getByText('時間の承認率：66%')).toBeTruthy();
  expect(screen.getByText(/承認待ちの提出時間：4時間0分/)).toBeTruthy();
  rerender(show({ date, state: 'remanded', previousApprovedSeconds }));
  expect(screen.getByText('時間の承認率：算出できません')).toBeTruthy();
  for (const seconds of [previousApprovedSeconds, 14400]) {
    rerender(show({ date, state: 'verified-work', seconds }));
    expect(screen.getByText('時間の承認率：100%')).toBeTruthy();
    expect(screen.getByText(/承認待ちの提出時間：提出値なし/)).toBeTruthy();
  }
});
