import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { ServiceRecordDocument, type PdfReportData } from './ServiceRecordDocument';

// Inspect the document content before font encoding, including check marks.
vi.mock('@react-pdf/renderer', () => {
  const content = ({ children }: { children: ReactNode }) => <>{children}</>;
  return {
    Document: content, Page: content, View: content,
    Text: ({ children }: { children: ReactNode }) => children === '' ? '[empty tag]' : <>{children}</>,
    Svg: content,
    Polyline: () => '✓', StyleSheet: { create: (styles: unknown) => styles }, Font: { register: vi.fn() },
  };
});

function answers(template: PdfReportData['template'], data: PdfReportData['data']) {
  return renderToStaticMarkup(<ServiceRecordDocument reports={[{
    id: 'synthetic', clientName: '合成', helperName: '職員',
    startAt: '2026-12-20T00:00:00Z', endAt: '2026-12-20T01:00:00Z',
    template, data,
  }]} />);
}

it('preserves zero and uses a dash only for missing or blank answers', () => {
  const html = answers([
    { id: 'a', label: '測定', type: 'number' },
    { id: 'b', label: '未測定', type: 'number' },
    { id: 'c', label: '空欄', type: 'text' },
  ], { a: 0, b: null, c: '' });
  expect(html).toContain('測定: 0未測定: -空欄: -');
});

it('checks only positive answers and omits stale conditional detail', () => {
  const html = answers([
    { id: 'a', label: '介助', type: 'checkbox', hasDetail: true },
    { id: 'b', label: '確認', type: 'checkbox', hasDetail: true },
  ], { a: 'false', a_detail: '古い補足', b: true, b_detail: '実施内容' });
  expect(html).not.toContain('✓介助');
  expect(html).not.toContain('古い補足');
  expect(html).toContain('✓確認詳細・補足: 実施内容');
});

it.each([['true', true], [false, false], ['unknown', false], [null, false]] as const)(
  'renders the expected check mark for %j',
  (value, checked) => {
    const html = answers([{ id: 'a', label: '確認', type: 'checkbox' }], { a: value });
    expect(html.includes('✓確認')).toBe(checked);
  },
);

it('keeps always-visible details and selected other answers under the right fields', () => {
  const html = answers([
    { id: 'a', label: '測定', type: 'number', hasDetail: true, detailMode: 'always', detailLabel: '状態' },
    { id: 'b', label: '食事', type: 'multicheckbox', options: '朝,他', hasDetail: true },
    { id: 'c', label: '種別', type: 'select', options: '朝,その他', hasDetail: true },
    { id: 'd', label: '分類', type: 'select', options: '昼,他', hasDetail: true },
  ], { a: 0, a_detail: '透明', b: ['他'], b_detail: '間食', c: 'その他', c_detail: '補食', d: '昼', d_detail: '非表示' });
  expect(html).toContain('測定: 0状態: 透明');
  expect(html).toContain('詳細・補足: 間食');
  expect(html).toContain('詳細・補足: 補食');
  expect(html).not.toContain('非表示');
});

it('does not print stale details on unsupported fields or empty choice tags', () => {
  const html = answers([
    { id: 'a', label: '自由', type: 'text', hasDetail: true, detailMode: 'always' },
    { id: 'b', label: '時刻', type: 'time', hasDetail: true, detailMode: 'always' },
    { id: 'c', label: '食事', type: 'select', options: ' 朝 , ,昼,' },
  ], { a: '回答', a_detail: '旧回答', b: '12:00', b_detail: '旧時刻', c: '' });
  expect(html).not.toContain('旧');
  expect(html).not.toContain('[empty tag]');
  expect(html).toContain('食事:朝昼');
});
