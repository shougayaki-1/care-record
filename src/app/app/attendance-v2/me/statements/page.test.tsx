// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import OwnStatementPage from './page';
import { ownStatementFixture } from './OwnStatementView.fixture';

const ports = vi.hoisted(() => ({
  enabled: vi.fn(),
  read: vi.fn(),
}));
vi.mock('./ownStatement', () => ({
  selfStatementEnabled: ports.enabled,
  ownStatement: ports.read,
}));
vi.mock('next/navigation', () => ({
  notFound: () => { throw new Error('not found'); },
}));

beforeEach(() => {
  vi.resetAllMocks();
  ports.enabled.mockReturnValue(true);
  ports.read.mockResolvedValue(ownStatementFixture);
});
afterEach(cleanup);

describe('own published statement navigation', () => {
  async function page(month?: string | string[]) {
    return OwnStatementPage({ searchParams: Promise.resolve({ month }) });
  }

  it.each([undefined, true as const])('retains admitted statement and neutral return destinations (archived=%s)', async archived => {
    ports.read.mockResolvedValue({ ...ownStatementFixture, archived });
    render(await page('2026-11'));
    expect(ports.read).toHaveBeenCalledExactlyOnceWith('2026-11');
    const nav = within(screen.getByRole('navigation', { name: '勤怠の確認先' }));
    expect(nav.getByRole('link', { name: 'マイ勤怠に戻る' }).getAttribute('href')).toBe('/app/attendance-v2/me');
    expect(screen.getByRole('link', { name: '勤怠・給与トップに戻る' }).getAttribute('href')).toBe('/app/attendance-v2');
    expect(screen.getByLabelText('給与期間の開始月')).toHaveProperty('value', '2026-11');
    expect(screen.getByText(/2026-11-16 から 2026-12-16/)).toBeTruthy();
    expect(screen.getByText(archived ? /以前の公開版です/ : /公開された確定版です/)).toBeTruthy();
  });

  it('does not read or render when disabled', async () => {
    ports.enabled.mockReturnValue(false);
    await expect(page()).rejects.toThrow('not found');
    expect(ports.read).not.toHaveBeenCalled();
  });

  it('does not render an unauthorized or unavailable statement', async () => {
    ports.read.mockResolvedValue(null);
    await expect(page()).rejects.toThrow('not found');
  });

  it('does not render if the release switch stops during the read', async () => {
    ports.enabled.mockReturnValueOnce(true).mockReturnValue(false);
    await expect(page()).rejects.toThrow('not found');
  });

  it('does not read malformed month parameters', async () => {
    await expect(page(['2026-11', '2026-12'])).rejects.toThrow('not found');
    expect(ports.read).not.toHaveBeenCalled();
  });
});
