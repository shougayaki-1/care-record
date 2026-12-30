// Offline UI exercise with synthetic data. No browser endpoint, credentials or server.
// node --import tsx --test scripts/testing/closure-history-example-dom.test.mjs
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createElement, act } from 'react';
import { JSDOM } from 'jsdom';

let dom, root, view, mount;
before(async () => {
  dom = new JSDOM('<!doctype html><html lang="ja"><body><main></main></body></html>', { url: 'https://example.invalid/' });
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.HTMLElement = dom.window.HTMLElement;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  mount = document.querySelector('main');
  ({ OwnMonthClosureView: view } = await import('../../src/app/app/attendance-v2/me/month-closure/OwnMonthClosureView.tsx'));
  const { createRoot } = await import('react-dom/client');
  root = createRoot(mount);
});
after(async () => { if (root) await act(() => root.unmount()); dom?.window.close(); });

const reading = label => {
  const term = [...mount.querySelectorAll('dt')].find(dt => dt.textContent === label);
  assert.ok(term, label);
  return term.nextElementSibling.textContent;
};
const open = () => [...mount.querySelectorAll('button')].find(button => button.textContent.includes('架空例で見る'));
const go = label => [...mount.querySelectorAll('a')].find(a => a.textContent === label)?.getAttribute('href');
async function choose(stage) {
  const radio = mount.querySelector('input[type=radio][value="' + stage + '"]');
  assert.ok(radio);
  await act(() => radio.click());
  assert.equal(radio.checked, true);
}
const props = { month: '2026-06', label: '2026年6月', state: 'reopened', canReturnToDashboard: true,
  adjacent: { previousMonth: '2026-05', nextMonth: '2026-07' } };
async function render(overrides = {}) { await act(() => root.render(createElement(view, { ...props, ...overrides }))); }

test('navigates by existing month only and does not confuse the live status with the closed fictional examples', async () => {
  await render();
  const href = '/app/attendance-v2/me/month-closure?month=';
  assert.equal(go('前の月'), href + '2026-05');
  assert.equal(go('次の月'), href + '2026-07');
  assert.equal(go('同じ月の実働を開く'), '/app/attendance-v2/me/actuals?month=2026-06');
  assert.equal(go('同じ月のマイ勤怠へ戻る'), '/app/attendance-v2/me?month=2026-06');
  assert.match(mount.querySelector('[role=alert]').textContent, /再締めを待って/);
  assert.match(mount.textContent, /この画面では取得していません/);
  const toggle = open();
  assert.equal(toggle.getAttribute('aria-expanded'), 'false');
  assert.equal(mount.querySelector('dl'), null);
  await act(() => toggle.click());
  assert.ok(document.getElementById(toggle.getAttribute('aria-controls')));
  assert.equal(reading('現在の締め'), '初回の締め（第1版）：8時間0分');
  assert.equal(reading('旧確定との差'), '比較する旧版なし');
  await choose('corrected');
  assert.equal(reading('現在の締め'), '確定版を確認できません');
  assert.equal(reading('以前の締め記録'), '初回の締め（第1版）：8時間0分');
  assert.equal(reading('旧確定との差'), '0時間30分増加');
  await choose('reopened');
  assert.equal(reading('訂正後の実働'), '8時間30分');
  await choose('reclosed');
  assert.equal(reading('現在の締め'), '再締め（第2版）：8時間30分');
  assert.match(mount.querySelector('[role=alert]').textContent, /再締めを待って/);
  await choose('unverified');
  assert.equal(reading('訂正後の実働'), '未確認');
  assert.equal(reading('旧確定との差'), '未確認');
  assert.equal(reading('以前の締め記録'), '初回の締め（第1版）：8時間0分');
  assert.equal(mount.querySelector('form,[type=submit]'), null);
  await render({ month: '2026-07', label: '2026年7月', state: 'unavailable', adjacent: { previousMonth: '2026-06', nextMonth: '2026-08' } });
  assert.equal(mount.querySelector('dl'), null);
  assert.equal(go('再読み込み'), href + '2026-07');
  assert.doesNotMatch(mount.textContent, /8時間|0時間/);
});
test('does not expose unsupported month bounds or carry a stale actual status', async () => {
  await render({ canReturnToDashboard: false, adjacent: { previousMonth: null, nextMonth: null } });
  assert.equal(go('同じ月のマイ勤怠へ戻る'), undefined);
  assert.equal(go('同じ月の実働を開く'), '/app/attendance-v2/me/actuals?month=2026-06');
  await render({ month: '9999-11', label: '9999年11月', state: 'period-in-progress', adjacent: { previousMonth: '9999-10', nextMonth: '9999-12' } });
  assert.equal(go('次の月'), undefined);
  assert.match(mount.querySelector('[role=alert]').textContent, /終了する前/);
  await render({ month: '1000-01', label: '1000年1月', state: 'not-confirmed', adjacent: { previousMonth: null, nextMonth: '1000-02' } });
  assert.equal(go('前の月'), undefined);
  assert.match(mount.querySelector('[role=alert]').textContent, /確認できていません/);
});
