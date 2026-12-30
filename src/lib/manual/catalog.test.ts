import assert from 'node:assert/strict';
import { it } from 'vitest';
import {
  guides,
  deferredGuideIds,
  getGuide,
  manualHref,
  normalizeManualQuery,
  resolveManualHash,
  searchManual,
  type ManualHit,
} from './catalog';

const asIds = (hits: readonly ManualHit[]) => hits.map(({ guide }) => guide.id);
const asResult = (hit: Pick<ManualHit, 'guide' | 'stepId'> | undefined) => [hit?.guide.id, hit?.stepId];
const hasText = (value: unknown) => typeof value === 'string' && value.trim().length > 0;

it('正規化: 全半角・大文字小文字・空白・カナ表記をそろえる', () => {
  for (const [left, right, normalized] of [
    ['　ＰＤＦ　', 'pdf', 'pdf'],
    [' Ｑｕｉｃｋ　ＧＵＩＤＥ ', 'quickguide', 'quickguide'],
    ['　ﾌｨﾙﾀｰ　', 'ふぃるたー', 'ふぃるたー'],
    ['　リスト\t表示 ', 'りすと表示', 'りすと表示'],
  ]) {
    assert.equal(normalizeManualQuery(left), normalized, left);
    assert.equal(normalizeManualQuery(right), normalized, right);
    assert.equal(normalizeManualQuery(normalized), normalized, '正規化結果に再適用しても不変');
  }
  assert.equal(normalizeManualQuery('\n　\t'), '');
});

it('検索: 固定ガイドのタイトル・言い換えは対応する先頭手順へ', () => {
  for (const [query, id] of [
    ['先月の提供記録を探す', 'past'],
    ['先月の記録が出ない', 'past'],
    ['過去の実績が消えた', 'past'],
    ['　ﾌｨﾙﾀｰ ', 'past'],
    ['自分のシフトから記録を開く', 'shift'],
    [' 予定 表 ', 'shift'],
  ]) {
    assert.deepEqual(asResult(searchManual(query)[0]), [id, 1], query);
  }
});

it('検索: 手順名と手順キーワードは該当ステップに着地し説明を返す', () => {
  for (const [query, id, stepId] of [
    ['先月の期間を指定する', 'past', 2],
    ['終了日', 'past', 2],
    ['検索する', 'past', 3],
    ['対象の記録を開く', 'past', 4],
    ['記録のある予定を探す', 'shift', 2],
    ['シフト内の記録', 'shift', 3],
  ] as const) {
    const hit = searchManual(query)[0];
    assert.deepEqual(asResult(hit), [id, stepId], query);
    assert.equal(hit.excerpt, getGuide(id)?.steps.find((step) => step.id === stepId)?.description, query);
  }
});

it('検索: FAQ・説明の部分一致を拾い、無関係な候補は返さない', () => {
  assert.deepEqual(asResult(searchManual('全件表示でも先月分が出ません')[0]), ['past', 1]);
  assert.deepEqual(asResult(searchManual('11月1日から30日')[0]), ['past', 2]);
  assert.deepEqual(searchManual('◇該当する公開ガイドなし◇'), []);
});

it('候補: 空欄時だけ静的画面を優先し、未登録画面は既定順', () => {
  const defaultOrder = asIds(searchManual(''));
  for (const context of [undefined, {}, { screenId: 'unused.screen' }, { screenId: 'SHIFTS.MY' }]) {
    assert.deepEqual(asIds(searchManual('　', context)), defaultOrder, context?.screenId);
  }
  assert.equal(asIds(searchManual('', { screenId: 'reports.list' }))[0], 'past');
  assert.equal(asIds(searchManual('', { screenId: 'shifts.my' }))[0], 'shift');
  assert.equal(new Set(defaultOrder).size, defaultOrder.length, 'ガイドを重複提案しない');
});

it('明示検索: 画面別の並べ替えをせず、繰り返し同じ順序と手順を返す', () => {
  for (const query of ['記録', '終了日', '予定表', '◇該当する公開ガイドなし◇']) {
    const expected = searchManual(query);
    for (const screenId of ['reports.list', 'shifts.my', 'unused.screen']) {
      assert.deepEqual(searchManual(query, { screenId }), expected, `${query} / ${screenId}`);
    }
  }
  const positions = new Map(guides.map(({ id }, index) => [id, index]));
  const tied = searchManual('');
  for (let i = 1; i < tied.length; i++) {
    assert.ok(tied[i - 1].score >= tied[i].score);
    if (tied[i - 1].score === tied[i].score) {
      const previous = positions.get(tied[i - 1].guide.id);
      const next = positions.get(tied[i].guide.id);
      assert.ok(previous !== undefined && next !== undefined && previous < next);
    }
  }
});

it('直リンク: 全公開ステップの固定IDが往復し、既存例の番号を維持する', () => {
  assert.equal(manualHref('past', 2), '/manual#past/2');
  assert.equal(manualHref('shift'), '/manual#shift/1');
  assert.deepEqual(asResult(resolveManualHash('#past')), ['past', 1]);
  for (const guide of guides) {
    for (const step of guide.steps) {
      const href = manualHref(guide.id, step.id);
      assert.equal(href, `/manual#${guide.id}/${step.id}`);
      assert.deepEqual(asResult(resolveManualHash(new URL(href, 'https://manual.example').hash)), [guide.id, step.id]);
    }
  }
});

it('直リンク: 未知手順は既知ガイド先頭、未知ガイドや不正形式は目次扱い', () => {
  assert.deepEqual(asResult(resolveManualHash('#past/999999')), ['past', 1]);
  for (const hash of ['', '#unknown-guide/1', 'past/2', '#Past/2', '#past/0', '#past/-1', '#past/01', '#past/2.0', '#past/2/', '#past/%32', '#past/2?view=list', '#past/2\n']) {
    assert.equal(resolveManualHash(hash), undefined, JSON.stringify(hash));
  }
  assert.equal(getGuide('unknown-guide'), undefined);
  assert.equal(manualHref('unknown-guide', 1), '/manual');
  assert.equal(manualHref('past', Number.NaN), '/manual');
  assert.equal(manualHref('past', 999999), '/manual');
});

it('追加記事の整合性: 公開・保留のID、手順、関連リンク、明示別名の不整合を検出する', () => {
  const publicIds = guides.map(({ id }) => id);
  const allIds = [...publicIds, ...deferredGuideIds];
  assert.equal(new Set(allIds).size, allIds.length, '公開または保留のIDが重複');
  for (const id of allIds) assert.match(id, /^[a-z][a-z0-9-]*$/);
  for (const id of deferredGuideIds) {
    assert.equal(getGuide(id), undefined);
    assert.equal(resolveManualHash(`#${id}/1`), undefined);
    assert.equal(manualHref(id, 1), '/manual');
  }
  const aliasOwners = new Map<string, string>();
  for (const guide of guides) {
    const { id, steps, screenIds } = guide;
    assert.equal(guide.schemaVersion, 1, id);
    assert.equal(guide.availability, 'public-guide', id);
    for (const value of [guide.title, guide.summary, guide.audience, guide.category]) assert.ok(hasText(value), id);
    assert.ok(screenIds.length > 0, id);
    assert.equal(new Set(screenIds).size, screenIds.length, id);
    for (const screenId of screenIds) assert.match(screenId, /^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)+$/);
    assert.equal(steps[0]?.id, 1, id);
    assert.equal(new Set(steps.map((step) => step.id)).size, steps.length, id);
    for (const step of steps) {
      assert.ok(Number.isSafeInteger(step.id) && step.id > 0, id);
      assert.ok(hasText(step.title) && hasText(step.description), `${id}/${step.id}`);
    }
    for (const related of guide.relatedIds) {
      assert.notEqual(related, id);
      assert.ok(publicIds.includes(related), `${id} -> ${related}`);
    }
    for (const alias of [guide.title, ...guide.keywords]) {
      const normalized = normalizeManualQuery(alias);
      assert.ok(normalized, id);
      assert.ok(!aliasOwners.has(normalized) || aliasOwners.get(normalized) === id, `公開ガイドの完全一致語が競合: ${alias}`);
      aliasOwners.set(normalized, id);
    }
  }
});
