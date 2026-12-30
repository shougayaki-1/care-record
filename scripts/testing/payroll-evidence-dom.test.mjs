// Offline synthetic DOM exercise; starts no server. In an installed checkout:
// node --import tsx --test scripts/testing/payroll-evidence-dom.test.mjs
import assert from 'node:assert/strict';
import { after, afterEach, before, beforeEach, test } from 'node:test';
import { JSDOM } from 'jsdom';
import { act, createElement } from 'react';

let dom, mount, root, Panel;
before(async () => {
  dom = new JSDOM('<!doctype html><html lang="ja"><body></body></html>', { url: 'https://example.invalid/' });
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.HTMLElement = dom.window.HTMLElement;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  ({ SyntheticPayrollEvidencePanel: Panel } = await import('../../src/features/attendance-v2/payroll-evidence/SyntheticPayrollEvidencePanel.tsx'));
});
beforeEach(async () => {
  const { createRoot } = await import('react-dom/client');
  mount = document.createElement('main');
  document.body.appendChild(mount);
  root = createRoot(mount);
  await act(() => root.render(createElement(Panel)));
});
afterEach(async () => { await act(() => root.unmount()); mount.remove(); });
after(() => dom.window.close());

const buttons = () => [...mount.querySelectorAll('button')];
async function click(label) {
  const button = buttons().find(b => b.textContent === label);
  assert.ok(button, label);
  await act(() => button.click());
}
const open = () => click('明細の架空例を見る');
const status = label => mount.querySelector('[role=status][aria-label="'+label+'"]')?.textContent;
const fields = () => [...mount.querySelectorAll('[aria-label="列の見本"] li')].map(li => li.textContent);

test('starts collapsed, labelled as fictional, without business inputs or actions', () => {
  assert.equal(buttons().length, 1);
  assert.equal(buttons()[0].getAttribute('aria-expanded'), 'false');
  assert.equal(document.getElementById(buttons()[0].getAttribute('aria-controls')).hidden, true);
  assert.match(mount.textContent, /正式給与ではなく/);
  assert.doesNotMatch(mount.textContent, /306,150円|17,540円/);
  assert.equal(mount.querySelector('a,input,form,textarea'), null);
});

test('X10 exposes separate, expandable rate and supplied-amount evidence for all six lines', async () => {
  await open();
  assert.match(mount.querySelector('h3').textContent, /306,150円/);
  const lines = [...mount.querySelectorAll('details')];
  assert.equal(lines.length,6);
  assert.match(lines[2].querySelector('summary').textContent, /訪問手当：17,000円/);
  await act(() => lines[2].querySelector('summary').click());
  assert.equal(lines[2].open,true);
  assert.match(lines[2].textContent, /85件 × 200円.*訪問単価 v7/);
  assert.match(lines[3].textContent, /提供額.*単価からの再計算はしていません/);
});

test('X11 and the expense example are never presented as gross pay or a combined total', async () => {
  await open(); await click('手当と経費');
  const headings = [...mount.querySelectorAll('h3')].map(x => x.textContent);
  assert.deepEqual(headings,['独自手当の候補：500円','別の架空例：経費 700円']);
  assert.match(mount.textContent,/手当A 100円：対象外/);
  assert.match(mount.textContent,/手当B 200円：採用/);
  assert.doesNotMatch(mount.textContent,/306,150円|1,200円/);
});

test('two revisions and two templates use the identical selected version, including exact seconds and leading zeros', async () => {
  await open(); await click('訂正前後とCSV');
  assert.match(status('選択した版の差分'), /17,540円.*36,000秒.*−2,000円.*−3,600秒/);
  assert.deepEqual(fields(),['合成行ID：0003','実働（秒）：36000','候補額（円）：17540']);
  await click('時間（小数2桁）・金額先頭');
  assert.deepEqual(fields(),['候補額（円）：17540','合成行ID：0003','実働（時間）：10.00']);
  await click('G1（1回目の訂正）');
  assert.match(status('選択した版の差分'),/19,540円.*39,600秒.*\+6,000円.*実働差：未確認/);
  assert.deepEqual(fields(),['候補額（円）：19540','合成行ID：0002','実働（時間）：11.00']);
  assert.doesNotMatch(status('列の見本'),/17540/);
  assert.equal(mount.querySelector('a,input,form,textarea'), null);
});

test('an incomplete version clears old fields; comparison never invents zero or earlier work time', async () => {
  await open(); await click('訂正前後とCSV'); await click('G0（初版）');
  assert.match(status('選択した版の差分'), /13,540円.*実働：未確認.*比較する前版はありません/);
  assert.match(status('列の見本'), /実働時間が未確認/);
  assert.deepEqual(fields(),[]);
  assert.doesNotMatch(status('列の見本'),/17540|0003|36000/);
  await click('時間（小数2桁）・金額先頭');
  assert.deepEqual(fields(),[]);
});

test('closing and reopening shows the initial view rather than a stale comparison', async () => {
  await open(); await click('訂正前後とCSV'); await click('G0（初版）'); await click('架空例を閉じる');
  assert.equal(mount.querySelector('details'), null);
  assert.equal(status('列の見本'),undefined);
  await open();
  assert.match(mount.querySelector('h3').textContent, /306,150円/);
  await click('訂正前後とCSV');
  assert.deepEqual(fields(),['合成行ID：0003','実働（秒）：36000','候補額（円）：17540']);
});
