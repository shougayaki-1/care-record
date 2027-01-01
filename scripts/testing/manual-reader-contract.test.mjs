import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { runInThisContext } from 'node:vm';
import { buildSync } from 'esbuild';
import { JSDOM } from 'jsdom';
import React from 'react';

const fixture = new JSDOM('<html lang="ja"><body></body></html>', { url: 'https://manual.example/manual' });
const { window } = fixture;
for (const name of ['window', 'document', 'navigator', 'HTMLElement', 'HTMLInputElement', 'Element', 'Node', 'MutationObserver', 'getComputedStyle'])
  Object.defineProperty(globalThis, name, { value: name === 'window' ? window : window[name], configurable: true });
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const { render, screen, fireEvent, cleanup, within } = await import('@testing-library/react');

// Only catalog + presentation components. No routing server, business page or record fixtures.
function loadPublicSource(path) {
  const file = resolve(path);
  const js = buildSync({ entryPoints: [file], bundle: true, write: false, platform: 'node',
    format: 'cjs', packages: 'external', jsx: 'automatic',
    alias: { '@': resolve('src') },
  }).outputFiles[0].text;
  const output = { exports: {} };
  // Evaluate the local bundled module with project package resolution.
  const fn = runInThisContext('(function(require,module,exports,__filename,__dirname){' + js + '\n})', { filename: file });
  fn(createRequire(file), output, output.exports, file, dirname(file));
  return output.exports;
}

const { manualArticles, articleHash, articleFromHash, searchManualArticles } = loadPublicSource('src/lib/manual/articles.ts');
const { searchManual, guides, manualHref, resolveManualHash } = loadPublicSource('src/lib/manual/catalog.ts');
const { ManualGuidePortal } = loadPublicSource('src/components/manual/ManualGuidePortal.tsx');
const { ManualHelpPanel } = loadPublicSource('src/components/manual/ManualHelpPanel.tsx');
const { publicManualHelpCatalog } = loadPublicSource('src/components/manual/manualHelpPublicCatalog.ts');
const h = React.createElement;

let operations = [];
const record = kind => { operations.push(kind); throw new Error('Unexpected fixture side effect: ' + kind); };
globalThis.fetch = window.fetch = () => record('fetch');
window.XMLHttpRequest.prototype.open = () => record('xhr');
window.Storage.prototype.setItem = () => record('storage');
afterEach(() => {
  cleanup();
  assert.deepEqual(operations, []);
  operations = [];
});

test('all 20 public articles are searchable by exact title and use disjoint, fixed anchors', () => {
  assert.equal(manualArticles.length, 20);
  assert.equal(new Set(manualArticles.map(a => a.id)).size, 20);
  for (const article of manualArticles) {
    assert.equal(searchManualArticles(article.title)[0].id, article.id);
    assert.equal(articleFromHash(articleHash(article.id)).id, article.id);
    assert.equal(resolveManualHash(articleHash(article.id)), undefined);
  }
  assert.equal(articleFromHash('#article-unknown'), undefined);
});

test('articles support normalized AND search, deterministic ordering, public-audience filtering and no unsolicited results', () => {
  assert.equal(searchManualArticles('スタッフ　職種')[0].id, 'staff');
  assert.equal(searchManualArticles('ｼﾌﾄ表')[0].id, 'shifts');
  assert.equal(searchManualArticles(' ｐｄｆ ')[0].id, 'ai-import');
  assert.deepEqual(searchManualArticles('職種', 'スタッフ'), []);
  assert.equal(searchManualArticles('用語集', 'スタッフ')[0].id, 'glossary');
  assert.deepEqual(searchManualArticles(''), []);
  assert.deepEqual(searchManualArticles('シフト'), searchManualArticles('シフト'));
});

test('phrase and exact-step matches beat AND matches, preserving fixed step links', () => {
  assert.equal(searchManual('過去の実績が消えた')[0].guide.id, 'past');
  for (const [query, id, step] of [['先月　終了日', 'past', 2], ['通知 既読', 'notification-dot', 2]]) {
    const hit = searchManual(query)[0];
    assert.deepEqual([hit.guide.id, hit.stepId], [id, step]);
    assert.equal(manualHref(id, step), '/manual#' + id + '/' + step);
    assert.deepEqual(searchManual(query, { screenId: 'shifts.my' }), searchManual(query));
  }
  assert.deepEqual(searchManual('先月 存在しない架空語'), []);
  for (const g of guides) for (const step of g.steps)
    assert.equal(resolveManualHash(manualHref(g.id, step.id).slice(7)).stepId, step.id);
});

test('article-only search restores the original result, focus and query; hash contains no free text', () => {
  const page = hash => h(ManualGuidePortal, { hash, hidden: hash.startsWith('#article-') });
  const container = hash => h('div', { 'data-manual-scroll': true }, page(hash));
  const view = render(container(''));
  const pane = view.container.firstElementChild;
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '職種' } });
  const region = () => within(screen.getByRole('region', { name: '関連する資料' }));
  const result = region().getByRole('link', { name: /職員・アカウント管理：職員/ });
  assert.equal(result.getAttribute('href'), '#article-staff');
  assert.match(screen.getByRole('status').textContent, /手順 0件・資料 1件/);
  let rowTop = 120;
  const bounds = window.HTMLElement.prototype.getBoundingClientRect;
  window.HTMLElement.prototype.getBoundingClientRect = function () {
    const rect = bounds.call(this);
    return this.getAttribute('href') === '#article-staff' ? { ...rect, top: rowTop } : rect;
  };
  try {
    fireEvent.click(result);
    view.rerender(container('#article-staff'));
    rowTop = 300;
    view.rerender(container('#'));
    assert.equal(pane.scrollTop, 180);
  } finally {
    window.HTMLElement.prototype.getBoundingClientRect = bounds;
  }
  assert.equal(screen.getByRole('searchbox').value, '職種');
  assert.equal(document.activeElement, region().getByRole('link', { name: /職員・アカウント管理：職員/ }));
});

test('explicit multi-term search opens its matched panel step, with one-step reading and layered Escape', () => {
  render(h(ManualHelpPanel, { catalog: publicManualHelpCatalog, screenId: 'history.list' }, h('p', null, '元の教材')));
  const original = screen.getByText('元の教材');
  const trigger = screen.getByRole('button', { name: '操作ガイド' });
  fireEvent.click(trigger);
  const panel = () => within(screen.getByRole('complementary', { name: '操作ガイド' }));
  fireEvent.change(panel().getByRole('textbox'), { target: { value: '先月 終了日' } });
  const chooser = () => panel().getByRole('button', { name: '先月の提供記録を探すの手順を読む' });
  fireEvent.click(chooser());
  const read = () => panel().getByRole('button', { name: '一手順ずつ読む' });
  fireEvent.click(read());
  assert.equal(document.activeElement, panel().getByRole('heading', { name: /2 \/ 4/ }));
  assert.equal(panel().getByRole('link', { name: '別タブで開く' }).getAttribute('href'), '/manual#past/2');
  fireEvent.click(panel().getByRole('button', { name: '次の説明' }));
  assert.equal(panel().getByRole('link', { name: '別タブで開く' }).getAttribute('href'), '/manual#past/3');
  fireEvent.keyDown(document.activeElement, { key: 'Escape' });
  assert.equal(document.activeElement, read());
  fireEvent.keyDown(document.activeElement, { key: 'Escape' });
  assert.equal(document.activeElement, chooser());
  fireEvent.keyDown(document.activeElement, { key: 'Escape' });
  assert.equal(document.activeElement, trigger);
  assert.equal(screen.getByText('元の教材'), original);
});

test('panel offers existing articles even with no exercise, and resets search if its public context changes', () => {
  const host = screenId => h(ManualHelpPanel, { catalog: publicManualHelpCatalog, screenId }, h('p', null, '本文'));
  const view = render(host('manual.index'));
  fireEvent.click(screen.getByRole('button', { name: '操作ガイド' }));
  const panel = () => within(screen.getByRole('complementary', { name: '操作ガイド' }));
  fireEvent.change(panel().getByRole('textbox'), { target: { value: '職種' } });
  assert.equal(panel().getByRole('link', { name: '職員・アカウント管理：職員を別タブで読む' }).getAttribute('href'), '/manual#article-staff');
  view.rerender(host('shifts.my'));
  assert.equal(panel().getByRole('textbox').value, '');
  assert.equal(panel().queryByRole('region', { name: '関連する資料' }), null);
});

test('guide index opens an actual chapter list, not the proposal; returning restores its launcher', () => {
  const view = render(h(ManualGuidePortal, { hash: '', hidden: false }));
  const trigger = () => screen.getByRole('link', { name: '資料の目次を開く' });
  assert.equal(trigger().getAttribute('href'), '#article-index');
  fireEvent.click(trigger());
  view.rerender(h(ManualGuidePortal, { hash: '#article-index', hidden: true }));
  view.rerender(h(ManualGuidePortal, { hash: '#', hidden: false }));
  assert.equal(document.activeElement, trigger());
});

test('the final reading step reports reading only and returns to the reader, without a business action', () => {
  render(h(ManualHelpPanel, { catalog: publicManualHelpCatalog, screenId: 'internal-work.history' }, h('p', null, '本文')));
  fireEvent.click(screen.getByRole('button', { name: '操作ガイド' }));
  const panel = within(screen.getByRole('complementary'));
  fireEvent.click(panel.getByRole('button', { name: '自分の内勤履歴を月ごとに見るの手順を読む' }));
  fireEvent.click(panel.getByRole('button', { name: '一手順ずつ読む' }));
  assert.equal(panel.queryByRole('button', { name: '前の説明' }), null);
  fireEvent.click(panel.getByRole('button', { name: '次の説明' }));
  assert.equal(panel.queryByRole('button', { name: '次の説明' }), null);
  fireEvent.click(panel.getByRole('button', { name: '読み終える' }));
  assert.equal(document.activeElement, panel.getByRole('button', { name: '一手順ずつ読む' }));
});

test('audience-only article results retain index order and unrelated steps do not combine', () => {
  assert.deepEqual(searchManualArticles('　', 'オーナー'),
    manualArticles.filter(a => a.audience === '全員' || a.audience.split('・').includes('オーナー')));
  assert.equal(searchManual('終了日 詳細').some(hit => hit.guide.id === 'past'), false);
});

test('practice reveals the selected synthetic search result or detail only after the action', () => {
  for (const [hash, action, result] of [
    ['#past/3', '検索', /検索結果1件：11月18日/],
    ['#past/4', '詳細', /記録の詳細：11月18日/],
    ['#shift/2', '記録を確認', /シフト内の記録：11月18日/],
    ['#shift/3', '詳細', /記録の詳細：11月18日/],
  ]) {
    const view = render(h(ManualGuidePortal, { hash, hidden: false }));
    fireEvent.click(screen.getByRole('button', { name: 'この手順を練習する' }));
    assert.equal(screen.queryByText(result), null);
    fireEvent.click(screen.getByRole('button', { name: action }));
    assert.match(screen.getByRole('status').textContent, result);
    view.unmount();
  }
});

test('moving between lessons on the same screen discards panel search and selection', () => {
  const page = hash => h(ManualGuidePortal, { hash, hidden: false });
  const view = render(page('#shift-month/1'));
  fireEvent.click(screen.getByRole('button', { name: '操作ガイド' }));
  const panel = () => within(screen.getByRole('complementary'));
  fireEvent.change(panel().getByRole('textbox'), { target: { value: '先月' } });
  fireEvent.click(panel().getByRole('button', { name: /先月の提供記録を探すの手順を読む/ }));
  view.rerender(page('#shift-view/1'));
  assert.equal(screen.queryByRole('complementary'), null);
  fireEvent.click(screen.getByRole('button', { name: '操作ガイド' }));
  assert.equal(panel().getByRole('textbox').value, '');
});
