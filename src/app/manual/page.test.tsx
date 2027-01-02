// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ManualPortalPage from './page';
import { manualArticles } from '@/lib/manual/articles';

function goToHash(hash: string) {
  act(() => {
    window.history.replaceState(null, '', `/manual${hash}`);
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  });
}

afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/manual');
  vi.unstubAllGlobals();
});

describe('/manual public guides', () => {
  it('searches for a step, navigates by its hash, and retains the search on return', async () => {
    goToHash('');
    render(<ManualPortalPage />);
    const search = screen.getByRole('searchbox', { name: '操作や困りごとで検索' });
    fireEvent.change(search, { target: { value: '終了日' } });
    const result = screen.getByRole('link', { name: /先月の提供記録を探す/ });
    expect(result.getAttribute('href')).toBe('#past/2');

    fireEvent.click(result);
    goToHash('#past/2');
    await screen.findByRole('heading', { name: /先月の期間を指定する/ });
    expect(document.activeElement?.textContent).toContain('先月の期間を指定する');
    expect(screen.getByRole('link', { name: '検索結果に戻る' }).getAttribute('href')).toBe('#');

    goToHash('');
    expect((screen.getByRole('searchbox', { name: '操作や困りごとで検索' }) as HTMLInputElement).value).toBe('終了日');
    expect(document.activeElement).toBe(screen.getByRole('link', { name: /先月の提供記録を探す/ }));
  });

  it('handles unknown hashes without exposing other guides and keeps legacy documentation reachable', async () => {
    goToHash('#not-in-this-catalog/2');
    render(<ManualPortalPage />);
    await screen.findByText(/リンク先の手順を開けません/);
    const nav = screen.getByRole('navigation');
    expect(within(nav).getAllByRole('link')).toHaveLength(manualArticles.length + 1);
    goToHash('#article-glossary');
    await screen.findByRole('heading', { name: '用語集', level: 1 });
    expect(screen.queryByRole('searchbox')).toBeNull();
    goToHash('#glossary-basics/2');
    await screen.findByRole('heading', { name: /利用者とスタッフを読み分ける/ });
    expect(screen.queryByRole('button', { name: 'この手順を練習する' })).toBeNull();
  });

  it('finds the current attendance and payroll guidance while keeping the old staff anchor', async () => {
    goToHash('');
    render(<ManualPortalPage />);
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: '給与明細' } });
    const result = within(screen.getByRole('region', { name: '関連する資料' })).getByRole('link', { name: /マイ勤怠・勤怠管理・給与管理/ });
    expect(result.getAttribute('href')).toBe('#article-attendance');
    goToHash('#article-attendance');
    expect(await screen.findByRole('heading', { name: 'マイ勤怠・勤怠管理・給与管理', level: 1 })).toBeTruthy();
    expect(screen.getByText(/従来の統計・予実管理は業務の参考集計/)).toBeTruthy();
    goToHash('#article-staff');
    expect(await screen.findByRole('heading', { name: '職員・アカウント管理：職員', level: 1 })).toBeTruthy();
  });

  it('visits a direct synthetic practice step and does not call fetch', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    goToHash('#past/2');
    render(<ManualPortalPage />);
    await screen.findByRole('heading', { name: /先月の期間を指定する/ });
    fireEvent.click(screen.getByRole('button', { name: 'この手順を練習する' }));
    fireEvent.click(screen.getByRole('button', { name: '期間を指定' }));
    expect(screen.getByRole('alert').textContent).toContain('開始日と終了日');
    fireEvent.change(screen.getByLabelText('開始日'), { target: { value: '2026-11-01' } });
    fireEvent.change(screen.getByLabelText('終了日'), { target: { value: '2026-11-30' } });
    fireEvent.click(screen.getByRole('button', { name: '期間を指定' }));
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('練習操作を確認しました'));
    expect(screen.getByRole('link', { name: '次の練習' }).getAttribute('href')).toBe('#past/3');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('handles no-match and maintains current results until Japanese IME commits', async () => {
    render(<ManualPortalPage />);
    const search = screen.getByRole('searchbox', { name: '操作や困りごとで検索' });
    fireEvent.compositionStart(search);
    fireEvent.change(search, { target: { value: 'かくていしていないそうさ' } });
    expect(screen.getByRole('heading', { name: 'よく使う手順' })).toBeTruthy();
    fireEvent.compositionEnd(search, { data: 'かくていしていないそうさ' });
    await screen.findByText(/手順が見つかりません/);
    fireEvent.click(screen.getByRole('button', { name: '検索をクリア' }));
    expect((search as HTMLInputElement).value).toBe('');
  });
});
