// Synthetic, offline DOM exercise. No server or browser endpoint is started.
// node --import tsx --test scripts/testing/visit-allowance-example-dom.test.mjs
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { visitComparisonCoverage } from '../../src/app/app/attendance-v2/visit-gap-comparison/month/visitComparisonCoverage.ts';
import { projectVisitAllowanceExample } from '../../src/features/attendance-v2/support-capacity/visitAllowanceExamples.ts';
import { JSDOM } from 'jsdom';
import { act, createElement } from 'react';

let dom, root, mount, Panel;
before(async () => {
  dom = new JSDOM('<!doctype html><html lang="ja"><body><main></main></body></html>', { url: 'https://example.invalid/' });
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.HTMLElement = dom.window.HTMLElement;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  mount = document.querySelector('main');
  ({ VisitAllowanceExamplePanel: Panel } = await import('../../src/features/attendance-v2/support-capacity/VisitAllowanceExamplePanel.tsx'));
  const { createRoot } = await import('react-dom/client');
  root = createRoot(mount);
  await act(() => root.render(createElement(Panel)));
});
after(async () => { if (root) await act(() => root.unmount()); dom?.window.close(); });

function reading(label) {
  const term = [...mount.querySelectorAll('dt')].find(dt => dt.textContent === label);
  assert.ok(term, label);
  return term.nextElementSibling.textContent;
}
async function choose(value) {
  const radio = mount.querySelector('input[type=radio][value="' + value + '"]');
  assert.ok(radio);
  await act(() => radio.click());
  assert.equal(radio.checked, true);
}
test('keeps six examples separate, preserves actuals, and clears stale quantities after each switch', async () => {
  const toggle = mount.querySelector('button');
  assert.equal(toggle.getAttribute('aria-expanded'), 'false');
  assert.equal(mount.querySelector('dl'), null);
  await act(() => toggle.click());
  assert.equal(toggle.getAttribute('aria-expanded'), 'true');
  assert.ok(document.getElementById(toggle.getAttribute('aria-controls')));
  assert.equal(mount.querySelectorAll('[type=radio]').length, 6);
  assert.deepEqual(['提供実績','記録などの付随業務','実働','承認された請求時間','確認済みの事業所負担'].map(reading), ['90分','15分','105分','60分','30分']);
  assert.equal(reading('現在の残枠'), '0分');
  for (const [scenario, expected] of [['added','40分'],['amended','20分'],['cancelled','0分'],['unknown','未確認']]) {
    await choose(scenario);
    assert.equal(reading('月末の超過見込み'), expected);
    assert.equal(reading('現在の残枠'), '0分');
    assert.equal(reading('実働'), '105分');
  }
  assert.match(mount.querySelector('[role=status]').textContent, /未確認/);
  await choose('changed');
  assert.equal(reading('提供と請求の時間差'), '45分');
  assert.equal(reading('確認済みの事業所負担'), '未確認');
  assert.equal(reading('実働'), '120分');
  assert.match(mount.querySelector('[role=status]').textContent, /訂正前の負担理由は引き継ぎません/);
  assert.equal(mount.querySelector('form,[type=submit],a'), null);
  await act(() => toggle.click());
  assert.equal(mount.querySelector('dl'), null);
  await act(() => toggle.click());
  assert.equal(reading('実働'), '105分');
});

test('changing the remaining schedule never changes the posted amount; only the applicable evidence is held', () => {
  for (const [id, forecastSeconds] of [['confirmed', 0], ['added', 2400], ['amended', 1200], ['cancelled', 0], ['unknown', null]]) {
    const { capacity } = projectVisitAllowanceExample(id);
    assert.deepEqual(capacity.posted, { state: 'known', value: { debitSeconds: 3600, remainingSeconds: 0, excessSeconds: 0 } });
    assert.equal(capacity.forecast.value?.excessSeconds ?? null, forecastSeconds);
    assert.deepEqual(capacity.verifiedWork, { state: 'known', value: 6300 });
  }
  const { record, capacity } = projectVisitAllowanceExample('changed');
  assert.equal(record.classification, 'review_needed');
  assert.equal(record.confirmedOfficeBurdenSeconds, null);
  assert.equal(capacity.confirmedOfficeBurden.state, 'held');
});

test('source coverage separates unpaired, matched, nonwork, unfinished and positive differences even at one second', () => {
  const date = '2028-04-10';
  const coverage = visitComparisonCoverage([
    { date, state: 'confirmed', workSeconds: 3601, visitSeconds: 3600, previousConfirmedSeconds: 7200 },
    { date: '2028-04-11', state: 'confirmed', workSeconds: 1800, visitSeconds: 1800, previousConfirmedSeconds: null },
    { date: '2028-04-12', state: 'nonwork', workSeconds: 0, visitSeconds: null, previousConfirmedSeconds: null },
    { date: '2028-04-13', state: 'confirmed', workSeconds: 1800, visitSeconds: null, previousConfirmedSeconds: null },
    { date: '2028-04-14', state: 'unavailable' },
    { date: '2028-04-15', state: 'pending', workSeconds: 1800, visitSeconds: 300, previousConfirmedSeconds: 3600 },
    { date: '2028-04-16', state: 'not-ended' },
  ]);
  assert.deepEqual(coverage, { elapsed: 6, aligned: 1, outside: [{ date, seconds: 1 }], nonwork: 1, unpaired: 3 });
});
