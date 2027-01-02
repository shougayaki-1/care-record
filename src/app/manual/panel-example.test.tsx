// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ManualPortalPage from './page';
import { manualArticles } from '@/lib/manual/articles';
import { manualHref, searchManual } from '@/lib/manual/catalog';

function move(hash = '') {
  act(() => {
    window.history.replaceState(null, '', '/manual' + hash);
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  });
}
function openExample() {
  const link = screen.getByRole('link', { name: '画面別の操作ガイドを試す' });
  const href = link.getAttribute('href')!;
  expect(href).toBe('#example:panel');
  move(href);
  return screen.getByRole('button', { name: '操作ガイド' });
}
const panel = () => within(screen.getByRole('complementary', { name: '操作ガイド' }));
afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/manual');
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('public /manual → static contextual help example', () => {
  it('opens only on request, preserves the ordinary search and restores its launcher on return', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    move();
    render(<ManualPortalPage />);
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: '終了日' } });
    expect(screen.queryByRole('radio')).toBeNull();
    const launcher = openExample();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('画面別の操作ガイドを試す');
    expect(screen.getByRole('heading', { level: 1 })).toBe(document.activeElement);
    expect(screen.queryByRole('complementary')).toBeNull();
    expect(screen.getByRole('radio', { name: '提供記録一覧' }).getAttribute('type')).toBe('radio');
    fireEvent.click(launcher);
    expect(panel().getAllByRole('listitem')[0].textContent).toContain('先月の提供記録を探す');
    expect(screen.getByRole('heading', { name: '見本：提供記録一覧' })).toBeTruthy();
    fireEvent.click(panel().getByRole('button', { name: '閉じる' }));
    expect(launcher).toBe(document.activeElement);
    expect(screen.getByRole('link', { name: '操作ガイドの一覧に戻る' }).getAttribute('href')).toBe('#');
    move();
    await waitFor(() => expect(screen.getByRole('link', { name: '画面別の操作ガイドを試す' })).toBe(document.activeElement));
    expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('終了日');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('switches only the fictitious screen, preserves catalog ranking for typed searches and resolves the same exact step', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    move('#example:panel');
    render(<ManualPortalPage />);
    fireEvent.click(screen.getByRole('button', { name: '操作ガイド' }));
    fireEvent.click(panel().getByRole('button', { name: '先月の提供記録を探すの手順を読む' }));
    fireEvent.click(screen.getByRole('radio', { name: '自分のシフト' }));
    expect(panel().queryByRole('button', { name: 'ガイド一覧に戻る' })).toBeNull();
    expect(panel().getAllByRole('listitem')[0].textContent).toContain('自分のシフトから記録を開く');
    expect(screen.getByRole('heading', { name: '見本：自分のシフト' })).toBeTruthy();
    const query = '先月の期間を指定する';
    const hit = searchManual(query)[0];
    expect([hit.guide.id, hit.stepId]).toEqual(['past', 2]);
    fireEvent.change(panel().getByRole('textbox'), { target: { value: query } });
    const first = panel().getAllByRole('listitem')[0];
    expect(first.textContent).toContain(hit.excerpt);
    fireEvent.click(within(first).getByRole('button', { name: hit.guide.title + 'の手順を読む' }));
    const link = panel().getByRole('link', { name: '別タブで開く' });
    expect(link.getAttribute('href')).toBe(manualHref(hit.guide.id, hit.stepId));
    expect(link.getAttribute('target')).toBe('_blank');
    move(link.getAttribute('href')!.split('/manual')[1]);
    await screen.findByRole('heading', { name: /先月の期間を指定する/ });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('includes later handbook articles and synthetic exercises without any panel-specific article table', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    move('#example:panel');
    render(<ManualPortalPage />);
    fireEvent.click(screen.getByRole('button', { name: '操作ガイド' }));
    expect(panel().getAllByRole('listitem')).toHaveLength(searchManual('').length);
    const search = panel().getByRole('textbox');
    fireEvent.change(search, { target: { value: '通知の既読とは' } });
    fireEvent.click(panel().getByRole('button', { name: /通知.*手順を読む/ }));
    expect(panel().getByRole('link', { name: '別タブで開く' }).getAttribute('href')).toBe('/manual#notification-dot/2');
    fireEvent.click(panel().getByRole('button', { name: 'ガイド一覧に戻る' }));
    fireEvent.change(panel().getByRole('textbox'), { target: { value: '個人の休日暦を開く' } });
    fireEvent.click(panel().getByRole('button', { name: '振替・代休を確認するの手順を読む' }));
    const drillHref = panel().getByRole('link', { name: '別タブで開く' }).getAttribute('href');
    expect(drillHref).toBe('/manual#holiday/1');

    move('#holiday/1');
    expect(screen.queryByRole('complementary')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'この手順を練習する' }));
    const scene = within(screen.getByRole('region', { name: '読み取りの練習' }));
    fireEvent.click(scene.getByRole('button', { name: '個人の休日暦を開く' }));
    expect(scene.getAllByRole('listitem')).toHaveLength(3);
    expect(scene.getByRole('link', { name: '次の練習' }).getAttribute('href')).toBe('#holiday/2');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('retains both old chapters and generic bad-link recovery separately from the public example', async () => {
    move('#example:panel');
    render(<ManualPortalPage />);
    move('#article-glossary');
    await screen.findByRole('heading', { name: '用語集', level: 1 });
    expect(screen.queryByRole('radio')).toBeNull();
    move('#example:unknown');
    expect(screen.queryByRole('radio')).toBeNull();
    expect(screen.getByText(/リンク先の手順を開けません/)).toBeTruthy();
    expect(within(screen.getByRole('navigation')).getAllByRole('link')).toHaveLength(manualArticles.length + 1);
  });

  it('starts from the public chapter itself, returns to the selected result, and never carries input between chapters', () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const xhrOpen = vi.spyOn(XMLHttpRequest.prototype, 'open');
    const read = vi.spyOn(Storage.prototype, 'getItem');
    const write = vi.spyOn(Storage.prototype, 'setItem');
    move('#article-common');
    render(<ManualPortalPage />);
    const original = screen.getByRole('heading', { name: '共通画面と基本操作', level: 1 });
    expect(screen.queryByRole('complementary')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '操作ガイド' }));
    const choice = panel().getByRole('button', { name: '通知ベルの点と「未読」の意味の手順を読む' });
    fireEvent.click(choice);
    fireEvent.click(panel().getByRole('button', { name: 'ガイド一覧に戻る' }));
    expect(document.activeElement).toBe(panel().getByRole('button', { name: choice.getAttribute('aria-label')! }));
    fireEvent.change(panel().getByRole('textbox'), { target: { value: '架空の検索語' } });
    expect(panel().getByRole('status').textContent).toContain('該当するガイドがありません');
    expect(window.location.hash).toBe('#article-common');
    expect(screen.getByRole('heading', { name: '共通画面と基本操作', level: 1 })).toBe(original);
    const fallback = panel().getByRole('link', { name: '用語集を別タブで開く' });
    expect(fallback.getAttribute('rel')).toBe('noopener noreferrer');
    move((fallback as HTMLAnchorElement).hash);
    expect(screen.getByRole('heading', { name: '用語集', level: 1 })).toBe(document.activeElement);
    expect(screen.queryByRole('complementary')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '操作ガイド' }));
    expect((panel().getByRole('textbox') as HTMLInputElement).value).toBe('');
    const section = panel().getByRole('heading', { name: 'この画面に関連する操作' });
    expect(within(section.nextElementSibling as HTMLElement).getAllByRole('listitem').some(
      el => el.textContent?.includes('用語集で基本の言葉を確認する'))).toBe(true);
    move('#article-proposal');
    expect(screen.queryByRole('button', { name: '操作ガイド' })).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(xhrOpen).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
  });

  it('follows the common chapter suggestion to the same public step and its read-only exercise', () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const persist = vi.spyOn(Storage.prototype, 'setItem');
    const xhr = vi.spyOn(XMLHttpRequest.prototype, 'open');
    move('#article-common');
    render(<ManualPortalPage />);
    fireEvent.click(screen.getByRole('button', { name: '操作ガイド' }));
    const query = '通知の既読とは';
    const hit = searchManual(query)[0];
    expect([hit.guide.id, hit.stepId]).toEqual(['notification-dot', 2]);
    fireEvent.change(panel().getByRole('textbox'), { target: { value: query } });
    fireEvent.click(panel().getByRole('button', { name: hit.guide.title + 'の手順を読む' }));
    const link = panel().getByRole('link', { name: '別タブで開く' }) as HTMLAnchorElement;
    expect(link.getAttribute('href')).toBe(manualHref(hit.guide.id, hit.stepId));
    move(link.hash);
    fireEvent.click(screen.getByRole('button', { name: 'この手順を練習する' }));
    const practice = within(screen.getByRole('region', { name: '読み取りの練習' }));
    fireEvent.click(practice.getByRole('button', { name: 'お知らせ A' }));
    expect(practice.getByRole('status').textContent).toContain('「既読」');
    fireEvent.click(practice.getByRole('button', { name: 'お知らせ B' }));
    expect(practice.getByRole('status').textContent).toContain('既読状態は変わりません');
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(xhr).not.toHaveBeenCalled();
    expect(persist).not.toHaveBeenCalled();
  });

  it('previews menu and unmapped contexts from the real entry without changing the manual index', () => {
    move();
    render(<ManualPortalPage />);
    const launch = openExample();
    fireEvent.click(launch);
    fireEvent.click(screen.getByRole('radio', { name: '上部メニュー' }));
    expect(panel().getByRole('heading', { name: 'この画面に関連する操作' })).toBeTruthy();
    fireEvent.change(panel().getByRole('textbox'), { target: { value: 'ベルの点' } });
    fireEvent.click(screen.getByRole('radio', { name: '案内が未登録の画面' }));
    expect(panel().queryByRole('heading', { name: 'この画面に関連する操作' })).toBeNull();
    expect(panel().getByRole('heading', { name: 'すべての操作' })).toBeTruthy();
    expect(panel().getAllByRole('listitem')).toHaveLength(searchManual('').length);
    expect((panel().getByRole('textbox') as HTMLInputElement).value).toBe('');
    expect(window.location.hash).toBe('#example:panel');
  });
});

it.each([
  ['history-day', '自分の履歴から特定の日の記録を探す'],
  ['internal-work-month', '自分の内勤履歴を月ごとに見る'],
])('公開教材 %s でガイドを開閉しても練習中の位置を失わない', (id, title) => {
  move('#' + id + '/1');
  render(<ManualPortalPage />);
  fireEvent.click(screen.getByRole('button', { name: 'この手順を練習する' }));
  const lesson = screen.getByRole('region', { name: '読み取りの練習' });
  const launcher = screen.getByRole('button', { name: '操作ガイド' });
  fireEvent.click(launcher);
  expect(panel().getAllByRole('listitem')[0].textContent).toContain(title);
  fireEvent.keyDown(panel().getByRole('textbox'), { key: 'Escape' });
  expect(document.activeElement).toBe(launcher);
  expect(screen.getByRole('region', { name: '読み取りの練習' })).toBe(lesson);
  expect(window.location.hash).toBe('#' + id + '/1');
});
