// node --test scripts/testing/attendance-own-month-display.test.mjs
// Static rendering of ordinary read-only components. Fixtures only; no server or application adapters.
import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createRoot } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

// Compile only the display tree in memory; never start a server, open a browser,
// fetch records or write bundles/caches. Use the repository's JSX and aliases.
const baseDir = fileURLToPath(new URL('../../', import.meta.url));
const bundle = await build({
  absWorkingDir: baseDir,
  stdin: { resolveDir: baseDir, loader: 'ts', contents: `
    export { SelfAttendancePageView } from './src/app/app/attendance-v2/me/SelfAttendancePageView';
    export { SelfVerifiedActualsView } from './src/app/app/attendance-v2/me/actuals/SelfVerifiedActualsView';
    export { OwnConfirmedScheduleView } from './src/app/app/attendance-v2/me/confirmed-schedule/OwnConfirmedScheduleView';
    export { OwnLeaveApplications, OwnLeaveDashboardReturn, OwnLeaveNavigation } from './src/app/app/attendance-v2/me/OwnLeaveApplications';
    export * from './src/app/app/attendance-v2/me/ownMonthPresentation';
    export { resolveSelfAttendanceMonth } from './src/app/app/attendance-v2/me/selfAttendanceMonth';
    export { parseSelfVerifiedActuals } from './src/features/attendance-v2/self-actuals/selfVerifiedActuals';
  ` }, jsx: 'automatic', bundle: true, write: false, platform: 'node', format: 'cjs',
  external: ['react','react/*','next/*','@mui/*','zod'],
});
const compiled = { exports: {} };
Function('module', 'exports', 'require', bundle.outputFiles[0].text)(compiled, compiled.exports, createRequire(import.meta.url));
const { SelfAttendancePageView, SelfVerifiedActualsView, OwnConfirmedScheduleView, OwnLeaveApplications, OwnLeaveDashboardReturn, OwnLeaveNavigation,
  actualVersionComparison, ownDayLinks, summarizeOwnLeave, resolveSelfAttendanceMonth, parseSelfVerifiedActuals } = compiled.exports;

const month = resolveSelfAttendanceMonth('2028-02', new Date('2028-02-29T04:00:00Z'));
const date = '2028-02-29';
const base = '/app/attendance-v2/me';
const path = base + '/confirmed-schedule';
const links = ownDayLinks(date);
const snapshotAt = '2028-02-29T04:00:00Z';
const rows = [
  { kind: 'leave', status: 'returned', responseDueAt: '2028-02-29T03:59:59Z' },
  { kind: 'leave', status: 'returned', responseDueAt: snapshotAt },
  { kind: 'leave', status: 'returned', responseDueAt: null },
  { kind: 'leave', status: 'pending' }, { kind: 'leave', status: 'approved' },
  { kind: 'expense', status: 'returned', responseDueAt: '2028-02-27T09:00:00Z' },
].map((row, i) => ({ ...row, key: 'example-' + i, submittedAt: '2028-02-28T00:00:00Z' }));
const view = { state: 'ready', snapshotAt, period: month.period, upcoming: [], attendance: { state: 'unavailable' }, applications: rows };
const page = { state: 'visible', month, view, verifiedMonthEntry: true, sourceDay: { state: 'unconfirmed-source', workDate: date } };
const version = (number, plan) => ({ version: number, plan, proposedAt: '2028-02-20T05:00:00Z', confirmedAt: '2028-02-21T05:00:00Z' });
const original = version(2, { kind: 'scheduled', intervals: [{ startSecond: 9*3600, endSecond: 17*3600 }] });
const selected = { month: month.month, dates: [
  { day: '2028-02-28', original: null, latest: original },
  { day: date, original, latest: version(27, { kind: 'cancelled', intervals: [] }) },
] };
const dom = (component, props) => new JSDOM(renderToStaticMarkup(React.createElement(component, props))).window.document;
const href = (doc, text) => [...doc.querySelectorAll('a')].find(a => a.textContent === text)?.getAttribute('href');
const days = [...Array.from({ length: 28 }, (_, i) => ({ date: '2028-02-' + String(i + 1).padStart(2, '0'), state: 'confirmed-nonwork', seconds: 0 })),
  { date, state: 'pending', seconds: 8*3600 + 1, previousApprovedSeconds: 8*3600 + 9 }];
function asResult(days, selectedDate = date) {
  const result = parseSelfVerifiedActuals({ month: month.month, days, selectedDate, status: 'available', asOf: date }, { ...month.period, month: month.month, selectedDate });
  assert.ok(result); return result;
}

test('snapshot-based overview: no expense leakage, due-now and missing dates are not counted overdue', () => {
  assert.deepEqual(summarizeOwnLeave(rows, snapshotAt), { total: 5, returned: 3, overdue: 1, pending: 1 });
  const doc = dom(SelfAttendancePageView, { page });
  assert.match(doc.querySelector('section[aria-labelledby="my-leave-title"]').textContent, /申請5件のうち、確認待ち1件・差戻し3件/);
  assert.equal(href(doc, '差戻しの休暇申請を確認'), base + '?view=leave&month=2028-02#leave-returned');
  assert.equal(href(doc, '取得時点で対応期限を過ぎた1件を確認'), base + '?view=leave&month=2028-02#leave-overdue');
  const leave = dom(OwnLeaveApplications, { view: { state: 'ready', snapshotAt,
    rows: rows.filter(r => r.kind === 'leave').map(({ key, status, responseDueAt, submittedAt }) => ({ key, status, responseDueAt, submittedAt })) } });
  assert.match(leave.body.textContent, /差戻しのうち取得時点で期限経過 1件/);
  assert.equal(leave.getElementById('leave-overdue').tagName, 'BUTTON');
  assert.equal(leave.getElementById('leave-returned').tagName, 'BUTTON');
});
test('failures do not render zero leave counts and a confirmed-empty list does not fabricate balances', () => {
  const failed = dom(SelfAttendancePageView, { page: { ...page, view: { state: 'failed' } } });
  assert.equal(failed.querySelector('#my-leave-title'), null);
  const empty = dom(SelfAttendancePageView, { page: { ...page, view: { ...view, applications: [] } } });
  const section = empty.querySelector('section[aria-labelledby="my-leave-title"]');
  assert.match(section.textContent, /確認済み一覧に休暇申請はありません/);
  assert.doesNotMatch(section.textContent, /残[数日]|差戻しの休暇申請を確認|期限を過ぎた/);
});
test('my page goes directly to the matching day in each read-only view', () => {
  const doc = dom(SelfAttendancePageView, { page });
  assert.equal(href(doc, date + ' の実働を確認'), links.actual);
  assert.equal(href(doc, date + ' の確定予定・版を確認'), links.confirmed);
  assert.equal(new URL(links.confirmed, 'https://example.invalid').searchParams.size, 2);
});
test('schedule→actuals→same plan and same day of the hub are real rendered targets', () => {
  const plan = dom(OwnConfirmedScheduleView, { selected, date, path });
  assert.ok(plan.querySelector('#schedule-' + date)); assert.equal(plan.querySelector('#schedule-2028-02-28'), null);
  assert.match(plan.body.textContent, /版 2・日本時間/); assert.match(plan.body.textContent, /版 27・日本時間/);
  assert.equal(href(plan, 'この日の実働の内訳を確認'), links.actual);
  const actuals = dom(SelfVerifiedActualsView, { month, result: asResult(days) });
  assert.ok(actuals.querySelector('#verified-actuals-selected-title'));
  assert.equal(href(actuals, '同じ日の確定予定・版を見る'), links.confirmed);
  assert.equal(href(actuals, 'マイ勤怠に戻る'), links.myDay);
  assert.ok(dom(SelfAttendancePageView, { page }).querySelector('#my-attendance-source-title'));
});
test('month index still shows all admitted days; day without a version does not imply a cancellation', () => {
  const daily = dom(OwnConfirmedScheduleView, { selected, date, path });
  assert.equal(href(daily, '同じ月の確定予定一覧へ戻る'), path + '?month=2028-02#schedule-' + date);
  const list = dom(OwnConfirmedScheduleView, { selected, date: null, path });
  assert.ok(list.querySelector('#schedule-2028-02-28')); assert.ok(list.querySelector('#schedule-' + date));
  const empty = dom(OwnConfirmedScheduleView, { selected, date: '2028-02-01', path });
  assert.match(empty.body.textContent, /この日の確定版は未登録/);
  assert.equal(href(empty, '同じ月の確定予定一覧へ戻る'), path + '?month=2028-02');
  assert.equal(href(empty, 'この日の実働の内訳を確認'), undefined);
});
test('past-approved index separates a pending change of seconds from monthly verified totals', () => {
  const result = asResult(days);
  const doc = dom(SelfVerifiedActualsView, { month, result });
  assert.equal(doc.querySelector('nav[aria-label="過去の承認値がある日の内訳"] a').getAttribute('href'), links.actual);
  assert.match(doc.querySelector('section[aria-labelledby="verified-actuals-selected-title"]').textContent, /今回の提出値との差（未承認）：0時間0分8秒減/);
  assert.equal(result.verifiedSubtotalSeconds, 0); assert.equal(result.verifiedDayCount, 28);
  assert.equal(href(doc, '承認履歴の日付一覧に戻る'), '#previous-actual-days');
  assert.ok(doc.querySelector('#previous-actual-days'));
});
test('increase, equal, unmeasured, and absent previous value are distinct', () => {
  const mk = (state, extra) => actualVersionComparison({ state, date, ...extra });
  assert.deepEqual(mk('verified-work', { seconds: 28801, previousApprovedSeconds: 28800 }), { previous: 28800, change: 1, kind: 'approved' });
  assert.deepEqual(mk('verified-work', { seconds: 28800, previousApprovedSeconds: 28800 }), { previous: 28800, change: 0, kind: 'approved' });
  for (const state of ['remanded','unknown']) assert.equal(mk(state,{ previousApprovedSeconds: 7200 }).change, null);
  assert.equal(mk('pending', { seconds: 3600 }), null);
  const doc = dom(SelfVerifiedActualsView, { month, result: asResult([...days.slice(0,-1), { date, state: 'remanded', previousApprovedSeconds: 7200 }]) });
  const reading = doc.querySelector('section[aria-labelledby="verified-actuals-selected-title"]').textContent;
  assert.match(reading, /過去の承認版（現在の合計には含みません）：2時間0分/);
  assert.doesNotMatch(reading, /0時間0分|今回の提出値との差|承認済み実働の変更/);
});
test('without a day selection month links remain and a partial month is not filled from other views', () => {
  const doc = dom(SelfVerifiedActualsView, { month, result: asResult(days, null) });
  assert.equal(href(doc, 'マイ勤怠に戻る'), base + '?month=2028-02');
  assert.equal(href(doc, '同じ日の確定予定・版を見る'), undefined);
  assert.equal(doc.querySelector('#verified-actuals-selected-title'), null);
});

test('opening the leave shortcut selects that subset and preserves the section across a month change or return', async () => {
  const screen = new JSDOM('<main id="test"></main>', {
    url: 'https://synthetic.example.invalid/app/attendance-v2/me?view=leave&month=2028-02#leave-overdue',
  });
  const keys = { window: screen.window, document: screen.window.document, Event: screen.window.Event, IS_REACT_ACT_ENVIRONMENT: true };
  const saved = new Map(Object.keys(keys).filter(k => Object.hasOwn(globalThis, k)).map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
  for (const [k, v] of Object.entries(keys)) Object.defineProperty(globalThis, k, { configurable: true, value: v, writable: true });
  const root = createRoot(document.querySelector('main'));
  try {
    const leaveRows = rows.filter(row => row.kind === 'leave');
    await React.act(async () => root.render(React.createElement(React.Fragment, {},
      React.createElement(OwnLeaveDashboardReturn, { month, ready: true }),
      React.createElement(OwnLeaveNavigation, { month }),
      React.createElement(OwnLeaveApplications, { view: { state: 'ready', snapshotAt, rows: leaveRows } }))));
    assert.equal(document.getElementById('leave-overdue').getAttribute('aria-pressed'), 'true');
    assert.equal(document.querySelectorAll('[aria-label="表示中の休暇申請"] li').length, 1);
    assert.equal(href(document, '次の月'), base + '?view=leave&month=2028-03#leave-overdue');
    assert.equal(href(document, 'マイ勤怠へ戻る'), base + '?month=2028-02#my-leave-title');
    await React.act(async () => document.getElementById('leave-returned').click());
    assert.equal(window.location.hash, '#leave-returned');
    assert.equal(document.querySelectorAll('[aria-label="表示中の休暇申請"] li').length, 3);
    assert.equal(href(document, '前の月'), base + '?view=leave&month=2028-01#leave-returned');
    assert.equal(document.querySelector('form').method, 'get');
    assert.ok(!document.querySelector('input[name="staffId"]'));
  } finally {
    await React.act(async () => root.unmount());
    screen.window.close();
    for (const k of Object.keys(keys)) {
      if (saved.has(k)) Object.defineProperty(globalThis, k, saved.get(k));
      else delete globalThis[k];
    }
  }
});
