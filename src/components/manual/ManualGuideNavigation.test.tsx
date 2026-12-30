// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ManualGuidePortal } from './ManualGuidePortal';

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function pick(label: string, value: string) {
  fireEvent.mouseDown(screen.getByRole('combobox', { name: label }));
  fireEvent.click(screen.getByRole('option', { name: value }));
}

it('対象者と分類の絞り込み・検索語・フォーカスをガイド往復で維持し、0件から条件だけ解除できる', () => {
  const fetch = vi.fn(); vi.stubGlobal('fetch', fetch);
  const view = render(<ManualGuidePortal hash="" hidden={false} />);
  fireEvent.click(screen.getByText('対象者・分類で絞る'));
  pick('対象者', '管理者');
  pick('ガイドの分類', '提供記録');
  const search = () => screen.getByRole('searchbox', { name: '操作や困りごとで検索' });
  fireEvent.change(search(), { target: { value: '終了日' } });
  const hit = screen.getByRole('link', { name: /先月の提供記録を探す/ });
  expect(hit.getAttribute('href')).toBe('#past/2');
  fireEvent.click(hit);
  view.rerender(<ManualGuidePortal hash="#past/2" hidden={false} />);
  expect(screen.getByRole('link', { name: '検索結果に戻る' })).toBeTruthy();
  view.rerender(<ManualGuidePortal hash="#" hidden={false} />);
  expect((search() as HTMLInputElement).value).toBe('終了日');
  expect(document.activeElement).toBe(screen.getByRole('link', { name: /先月の提供記録を探す/ }));
  const summary = screen.getByText('対象者・分類で絞る（管理者／提供記録）');
  fireEvent.click(summary);
  pick('ガイドの分類', '内勤');
  expect(screen.getByRole('status').textContent).toBe('0件');
  fireEvent.click(screen.getByRole('button', { name: '対象者・分類を外して探す' }));
  expect((search() as HTMLInputElement).value).toBe('終了日');
  expect(screen.getByRole('link', { name: /先月の提供記録を探す/ }).getAttribute('href')).toBe('#past/2');
  expect(fetch).not.toHaveBeenCalled();
});

const scenarios = [
  ['notification-dot', 1, 'すべての業務が完了した', '業務の結果は示しません', '未読の通知がある', '読み上げ名'],
  ['notification-dot', 2, 'お知らせ A', '「既読」', 'お知らせ B', '既読状態は変わりません'],
  ['internal-work-month', 1, '自分のシフト', 'シフトは予定', '自分の内勤履歴', '研修の行'],
  ['internal-work-month', 2, '例 B', '失敗を0件とは扱えません', '例 C', '実績はありません'],
  ['overnight-notation', 1, '開始日の朝9時', '同じ日ではありません', '開始日の次の日の朝9時', '次の日'],
  ['overnight-notation', 2, '4月30日', '開始日', '5月1日', '終了は5月1日9時'],
] as const;

it.each(scenarios)('%s/%i は直接練習でき、誤答・再選択・終了のいずれも記録を更新しない', (id, step, wrong, wrongHint, correct, rightHint) => {
  const fetch = vi.fn(); vi.stubGlobal('fetch', fetch);
  const xhr = vi.spyOn(XMLHttpRequest.prototype, 'open');
  const store = vi.spyOn(Storage.prototype, 'setItem');
  render(<ManualGuidePortal hidden={false} hash={`#${id}/${step}`} />);
  fireEvent.click(screen.getByRole('button', { name: 'この手順を練習する' }));
  const scene = within(screen.getByRole('region', { name: '読み取りの練習' }));
  fireEvent.click(scene.getByRole('button', { name: wrong }));
  expect(scene.getByRole('status').textContent).toContain(wrongHint);
  expect(scene.queryByRole('link', { name: '次の練習' })).toBeNull();
  fireEvent.click(scene.getByRole('button', { name: correct }));
  expect(scene.getByRole('status').textContent).toContain(rightHint);
  if (step === 1) expect(scene.getByRole('link', { name: '次の練習' }).getAttribute('href')).toBe(`#${id}/2`);
  for (const link of scene.getAllByRole('link')) expect(link.getAttribute('href')).toMatch(/^#[a-z-]+\/[12]$/);
  fireEvent.click(screen.getByRole('button', { name: '練習を終了' }));
  fireEvent.click(screen.getByRole('button', { name: 'この手順を練習する' }));
  expect(screen.getByRole('status').textContent).toBe('');
  expect(fetch).not.toHaveBeenCalled();
  expect(xhr).not.toHaveBeenCalled();
  expect(store).not.toHaveBeenCalled();
});

it('別手順を経由しても一覧の選択行と表示位置に戻る', () => {
  const portal = (hash: string) => <div data-manual-scroll><ManualGuidePortal hash={hash} hidden={false} /></div>;
  const view = render(portal(''));
  const pane = view.container.firstElementChild!;
  const result = () => screen.getByRole('link', { name: /先月の提供記録を探す/ });
  const hit = result();
  vi.spyOn(hit, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 160, 300, 56));
  fireEvent.click(hit);
  view.rerender(portal('#past/1'));
  view.rerender(portal('#past/3'));
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 480, 300, 56));
  view.rerender(portal('#'));
  expect(pane.scrollTop).toBe(320);
  expect(document.activeElement).toBe(result());
});

it('該当なしから条件をすべて解除し、検索欄で再入力できる', () => {
  render(<ManualGuidePortal hash="" hidden={false} />);
  fireEvent.click(screen.getByText('対象者・分類で絞る'));
  pick('ガイドの分類', '内勤');
  const input = screen.getByRole('searchbox') as HTMLInputElement;
  fireEvent.change(input, { target: { value: '該当しないキーワード' } });
  fireEvent.click(screen.getByRole('button', { name: 'すべての条件をクリア' }));
  expect(input.value).toBe('');
  expect(document.activeElement).toBe(input);
  expect(screen.getByText('よく使う手順')).toBeTruthy();
});
