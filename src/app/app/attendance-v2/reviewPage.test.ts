import { expect, it } from 'vitest';
import { firstReviewPage, parseReviewPage, previousRequest, reviewPageHref, reviewPosition } from './reviewPage';

const ids = Array.from({ length: 41 }, (_, i) => '11111111-2222-4333-8444-' + String(i + 1).padStart(12, '0'));
const parse = (a: unknown) => Array.isArray(a) && a.every(x => typeof x === 'string') ? a as string[] : null;
const id = (s: string) => s;

it('最終表示IDだけから前後へ進み、41件に欠落・重複がない', () => {
  const first = parseReviewPage({ rows: ids.slice(0,20), previous: null, next: ids[19] }, 20, firstReviewPage, parse, id);
  const second = parseReviewPage({ rows: ids.slice(20,40), previous: ids[20], next: ids[39] },
    20, { id: first!.next, reverse: false }, parse, id);
  const last = parseReviewPage({ rows: ids.slice(40), previous: ids[40], next: null },
    20, { id: second!.next, reverse: false }, parse, id);
  expect([...first!.rows, ...second!.rows, ...last!.rows]).toEqual(ids);
  expect(parseReviewPage({ rows: second!.rows, previous: ids[20], next: ids[39] },
    20, { id: last!.previous, reverse: true }, parse, id)).toEqual(second);
});
it('日付保持・正常なカーソルだけを受理し、空ページから前の要求へ戻せる', () => {
  const pos = { id: ids[19], reverse: false };
  const target = { id: ids[39], reverse: false };
  const url = new URL(reviewPageHref('/q', target, '2026-12-01', pos), 'https://example.test');
  expect(reviewPosition(Object.fromEntries(url.searchParams))).toEqual(target);
  expect(previousRequest(url.searchParams.get('from'))).toEqual(pos);
  expect(url.searchParams.get('day')).toBe('2026-12-01');
  expect(previousRequest('https://example.test')).toEqual(firstReviewPage);
  expect(reviewPosition({ before: ids[0], after: ids[1] })).toBeUndefined();
  expect(reviewPosition({ before: [ids[0]] })).toBeUndefined();
  expect(parseReviewPage({ rows: [], previous: null, next: null }, 20, target, parse, id)).not.toBeNull();
});
it('重複・境界再出現・表示外の疑似カーソル・件数超過を拒否', () => {
  const rows = ids.slice(0,10);
  for (const raw of [
    { rows, previous: null, next: ids[19] },
    { rows, previous: ids[0], next: ids[9] },
    { rows: [ids[1], ids[1]], previous: null, next: null },
    { rows: ids.slice(0,11), previous: null, next: ids[10] },
  ]) expect(parseReviewPage(raw, 10, firstReviewPage, parse, id)).toBeNull();
  expect(parseReviewPage({ rows, next: ids[9], previous: ids[0] }, 10,
    { id: ids[4], reverse: false }, parse, id)).toBeNull();
});
