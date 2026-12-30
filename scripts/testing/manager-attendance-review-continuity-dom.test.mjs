// Fixed read-only component snapshots, no server, database, credentials or actions.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { JSDOM } from 'jsdom';
import { ManualInitialReviewView } from '../../src/app/app/attendance-v2/initial-reviews/ManualInitialReviewView.tsx';
import { ManualCorrectionPanel } from '../../src/app/app/attendance-v2/ManualCorrectionPanel.tsx';

const workDate = '2028-02-29';
const root = '/app/attendance-v2/initial-reviews';
const query = '?returnMonth=2028-02&returnDay=' + workDate + '&returnKind=correction';
const detail = root + '/31100000-0000-4000-8000-000000000001';
const initialReviewHref = detail + query;
const href = detail + '/revision' + query;
const back = root + '/workbench?month=2028-02&workDate=' + workDate + '&kind=correction';
const workerLabel = '合成職員';
const intervals = [{ kind: 'work', from: '09:00:00', until: '10:00:00' }];
const record = { workDate, workerLabel, intervals, workedSeconds: 3600 };
const view = { workDate, workerLabel, rows: intervals, previousApprovedSeconds: 7200, proposedSeconds: 3600,
  reason: '合成理由', heldForReseal: false, canReview: false, canSubmit: false, canWithdraw: false };
const action = () => { throw Error('read-only scenario does not invoke actions'); };
function read(Component, props) {
  const doc = new JSDOM(renderToStaticMarkup(createElement(Component, props))).window.document;
  doc.querySelectorAll('style').forEach(style => style.remove());
  return doc;
}
const link = (doc, label) => [...doc.querySelectorAll('a')].find(a => a.textContent.trim() === label)?.getAttribute('href');

test('a read-only management sequence from the remanded/approved review to correction and back preserves the original date and filter', () => {
  for (const decisionState of ['remanded', 'approved']) {
    const initial = read(ManualInitialReviewView, { record: { ...record, decisionState }, readbackHref: initialReviewHref, backHref: back, revisionHref: href });
    assert.equal(link(initial, '提出後の訂正を確認'), href);
    assert.equal(link(initial, '担当案件一覧へ戻る'), back);
    assert.match(initial.body.textContent, /同じ案件/);
  }
  for (const state of ['pending', 'approved', 'remanded']) {
    const revision = read(ManualCorrectionPanel, { view: { ...view, state }, href, back, backLabel: '担当案件一覧へ戻る', initialReviewHref, action });
    assert.equal(link(revision, '元の本人提出の確認へ戻る'), initialReviewHref);
    assert.equal(link(revision, '担当案件一覧へ戻る'), back);
    assert.equal(link(revision, '現在の訂正状況を確認'), href);
    assert.match(revision.body.textContent, /合成職員/);
    assert.equal(revision.querySelector('button[type=submit]'), null);
  }
});
test('no extra path when the existing read does not supply a correction detail, or when no separate return origin exists', () => {
  const initial = read(ManualInitialReviewView, { record: { ...record, decisionState: 'approved' }, readbackHref: initialReviewHref, backHref: back });
  assert.equal(link(initial, '提出後の訂正を確認'), undefined);
  const directly = read(ManualCorrectionPanel, { view: { ...view, state: 'approved' }, href, back: initialReviewHref, initialReviewHref, action });
  assert.equal(link(directly, '元の本人提出の確認へ戻る'), undefined);
  assert.equal(link(directly, '元の勤務へ戻る'), initialReviewHref);
});
