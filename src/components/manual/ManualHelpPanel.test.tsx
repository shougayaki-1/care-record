// @vitest-environment jsdom
import { useState } from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ManualHelpPanel } from './ManualHelpPanel';
import { syntheticManualCatalog } from './ManualHelpPanel.story-fixture';

afterEach(cleanup);

function Fixture({ screenId }: { screenId?: string }) {
  const [work, setWork] = useState('');
  return (
    <ManualHelpPanel catalog={syntheticManualCatalog} screenId={screenId}>
      <label>合成の入力欄<input value={work} onChange={(event) => setWork(event.target.value)} /></label>
    </ManualHelpPanel>
  );
}

const panel = () => within(screen.getByRole('complementary', { name: '操作ガイド' }));
const search = () => panel().getByRole('textbox', { name: '操作や困りごとで検索' });
const opener = () => screen.getByRole('button', { name: '操作ガイド' });

describe('optional read-only help panel', () => {
  it('suggests only related guidance and keeps nonmatching guides in the list', () => {
    render(<Fixture screenId="shifts.my" />);
    expect(screen.queryByRole('complementary')).toBeNull();
    expect(screen.getByRole('link', { name: 'マニュアルを別タブで開く' }).getAttribute('href')).toBe('/manual');
    fireEvent.click(opener());
    expect(document.activeElement).toBe(search());
    expect(panel().getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      expect.stringContaining('予定を確認する'),
      expect.stringContaining('過去の提供記録を探す'),
    ]);
  });

  it('preserves a matched step and work input through search, detail and Escape', async () => {
    render(<Fixture screenId="shifts.my" />);
    const original = screen.getByRole('textbox', { name: '合成の入力欄' }) as HTMLInputElement;
    fireEvent.change(original, { target: { value: '手元のメモ' } });
    fireEvent.click(opener());
    fireEvent.change(search(), { target: { value: '不一致' } });
    expect(panel().getByText(/該当するガイドがありません/)).toBeTruthy();
    fireEvent.click(panel().getByRole('button', { name: '検索を解除' }));
    expect(document.activeElement).toBe(search());
    fireEvent.change(search(), { target: { value: '結果を確認' } });
    expect(panel().getByText('表示された対象月を確認します。')).toBeTruthy();
    expect(panel().queryByText('予定を確認する')).toBeNull();
    const scrollArea = screen.getByRole('complementary', { name: '操作ガイド' });
    scrollArea.scrollTop = 242;
    fireEvent.click(panel().getByRole('button', { name: '過去の提供記録を探すの手順を読む' }));
    expect(scrollArea.scrollTop).toBe(0);
    const heading = panel().getByRole('heading', { name: '過去の提供記録を探す' });
    await waitFor(() => expect(document.activeElement).toBe(heading));
    expect(panel().getByText('別タブで開く手順')).toBeTruthy();
    expect(panel().getByRole('link', { name: '別タブで開く' }).getAttribute('href')).toBe('/manual#past/2');
    fireEvent.keyDown(heading, { key: 'Escape' });
    const origin = panel().getByRole('button', { name: '過去の提供記録を探すの手順を読む' });
    await waitFor(() => expect(document.activeElement).toBe(origin));
    expect(scrollArea.scrollTop).toBe(242);
    expect((search() as HTMLInputElement).value).toBe('結果を確認');
    fireEvent.keyDown(origin, { key: 'Escape' });
    expect(document.activeElement).toBe(opener());
    expect(screen.queryByRole('complementary')).toBeNull();
    expect(screen.getByRole('textbox', { name: '合成の入力欄' })).toBe(original);
    expect(original.value).toBe('手元のメモ');
  });

  it('waits for Japanese composition and ignores the composition Escape', () => {
    render(<Fixture screenId="shifts.my" />);
    fireEvent.click(opener());
    fireEvent.compositionStart(search());
    fireEvent.change(search(), { target: { value: 'けっか' } });
    expect(panel().getByText('2 件のガイド')).toBeTruthy();
    fireEvent.keyDown(search(), { key: 'Escape', keyCode: 229 });
    expect(panel().getByText('2 件のガイド')).toBeTruthy();
    fireEvent.change(search(), { target: { value: '結果を確認' } });
    fireEvent.compositionEnd(search(), { data: '結果を確認' });
    expect(panel().getByText('1 件のガイド')).toBeTruthy();
    expect(panel().getByText('表示された対象月を確認します。')).toBeTruthy();
  });

  it('does not keep a previous screen’s help detail on an unregistered screen', () => {
    const { rerender } = render(<Fixture screenId="shifts.my" />);
    fireEvent.click(opener());
    fireEvent.click(panel().getByRole('button', { name: '予定を確認するの手順を読む' }));
    const original = screen.getByRole('textbox', { name: '合成の入力欄' });
    rerender(<Fixture screenId="unknown.screen" />);
    expect(panel().queryByText('別タブで開く手順')).toBeNull();
    expect(panel().queryByText('この画面に関連する操作')).toBeNull();
    expect(panel().getByText('すべての操作')).toBeTruthy();
    expect(panel().getByRole('link', { name: '別タブで開く' }).getAttribute('href')).toBe('/manual');
    expect(screen.getByRole('textbox', { name: '合成の入力欄' })).toBe(original);
  });

  it('offers a reachable glossary for an empty catalog instead of asking to clear a nonexistent search', () => {
    render(<ManualHelpPanel catalog={{ ...syntheticManualCatalog, searchManual: () => [] }}>
      <p>公開の説明文</p>
    </ManualHelpPanel>);
    fireEvent.click(opener());
    expect(panel().getByRole('status').textContent).toContain('表示できる操作ガイドはまだありません');
    expect(panel().queryByRole('button', { name: '検索を解除' })).toBeNull();
    expect(panel().getByRole('link', { name: '用語集を別タブで開く' }).getAttribute('href')).toBe('/manual#article-glossary');
    const searchBox = search();
    expect(searchBox.getAttribute('maxlength')).toBe('120');
    expect(searchBox.getAttribute('autocomplete')).toBe('off');
    const descriptionId = searchBox.getAttribute('aria-describedby')!;
    expect(document.getElementById(descriptionId)?.textContent).toContain('氏名や記録の内容は入力しない');
  });
});
