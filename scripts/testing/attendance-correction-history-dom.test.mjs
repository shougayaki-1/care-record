// Offline DOM rendering of the actual presentation, with fixed synthetic values.
// node --import tsx --test scripts/testing/attendance-correction-history-dom.test.mjs
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { test } from 'node:test';
import { OwnActualHistory } from '../../src/app/app/attendance-v2/me/actuals/OwnActualHistory.tsx';

const days = [
  { date: '2028-02-25', state: 'verified-work', seconds: 3600, previousApprovedSeconds: 7200 },
  { date: '2028-02-26', state: 'pending', seconds: 3601, previousApprovedSeconds: 3600 },
  { date: '2028-02-27', state: 'remanded', previousApprovedSeconds: 7200 },
  { date: '2028-02-28', state: 'unknown', reason: 'recheck-required', previousApprovedSeconds: 3600 },
  { date: '2028-02-29', state: 'confirmed-nonwork', seconds: 0 },
];
function markup(days, selectedDate) {
  const html = renderToStaticMarkup(createElement(OwnActualHistory, { days, selectedDate }));
  const doc = new JSDOM(html).window.document;
  doc.querySelectorAll('style').forEach(style => style.remove());
  return doc;
}
test('T46: old 120 minutes and revised 60 minutes shown independently; pending and unknown do not become approved', () => {
  const doc = markup(days, days[0].date);
  const rows = [...doc.querySelectorAll('nav li')];
  assert.equal(rows.length, 4);
  assert.ok(doc.querySelector('details').open);
  assert.match(doc.body.textContent, /承認済みの比較 1日・承認待ち 1日・現行未確認 2日/);
  assert.match(rows[0].textContent, /過去の承認値2時間0分承認済み実働1時間0分承認済みの増減1時間0分減/);
  assert.match(rows[1].textContent, /提出値の増減（未承認）0時間0分1秒増/);
  for (const row of rows.slice(2)) {
    assert.match(row.textContent, /現在の実働は未確認実働の増減未確認/);
    assert.doesNotMatch(row.textContent, /実働の増減0時間|承認済みの増減/);
  }
  assert.equal(rows[0].querySelector('a').getAttribute('aria-current'), 'true');
  assert.equal(rows[0].querySelector('a').getAttribute('href'), '/app/attendance-v2/me/actuals?month=2028-02&date=2028-02-25#verified-actuals-selected-title');
  assert.equal(doc.querySelector('button,input,form'), null);
});
test('date navigation does not carry prior values into a month without displayed history', () => {
  const doc = markup(days, null);
  assert.equal(doc.querySelector('details').open, false);
  assert.equal(doc.querySelector('[aria-current]'), null);
  assert.equal(markup(days.slice(-1), null).querySelector('details'), null);
  const pending = markup([{ ...days[0], state: 'pending' }], days[0].date);
  assert.match(pending.body.textContent, /過去の承認値2時間0分承認待ちの提出値1時間0分提出値の増減（未承認）1時間0分減/);
  assert.doesNotMatch(pending.body.textContent, /承認済みの増減/);
  const same = markup([{ ...days[0], seconds: 7200 }], days[0].date);
  assert.match(same.body.textContent, /承認済みの増減増減なし/);
});
