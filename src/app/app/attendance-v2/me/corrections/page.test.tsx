// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Page from './page';

const m=vi.hoisted(()=>({ entry:vi.fn(), prepare:vi.fn(), notFound:vi.fn(()=>{throw new Error('synthetic not found');}) }));
vi.mock('next/navigation',()=>({notFound:m.notFound}));
vi.mock('../../manualRevisionServer',()=>({readOwnCorrectionEntry:m.entry,prepareManualCorrection:m.prepare}));
const route=(workDate?:string)=>Page({searchParams:Promise.resolve({workDate})});

beforeEach(()=>{
  vi.resetAllMocks();
  vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED','true');
  m.notFound.mockImplementation(()=>{throw new Error('synthetic not found');});
  m.entry.mockResolvedValue(true);
  m.prepare.mockResolvedValue(null);
});
afterEach(()=>vi.unstubAllEnvs());

describe('independent correction date entry',()=>{
  it('requires the real separate admission even without an initial-entry link',async()=>{
    m.entry.mockResolvedValue(false);
    await expect(route('2026-06-30')).rejects.toThrow('synthetic not found');
    expect(m.prepare).not.toHaveBeenCalled();
  });
  it('offers a fixed authorized day only after the correction receipt',async()=>{
    const denied=renderToStaticMarkup(await route('2026-06-30'));
    expect(denied).not.toContain('href="/app/attendance-v2/me/manual/2026-06-30/revision"');
    m.prepare.mockResolvedValue({view:{workDate:'2026-06-30'}});
    const ready=renderToStaticMarkup(await route('2026-06-30'));
    expect(ready).toContain('href="/app/attendance-v2/me/manual/2026-06-30/revision"');
    expect(m.prepare).toHaveBeenLastCalledWith({workDate:'2026-06-30'});
    m.prepare.mockClear();
    await route('2026-06-31');
    expect(m.prepare).not.toHaveBeenCalled();
  });
  it('does not disclose a link when admission changes after the date read',async()=>{
    m.entry.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    m.prepare.mockResolvedValue({view:{workDate:'2026-06-30'}});
    await expect(route('2026-06-30')).rejects.toThrow('synthetic not found');
  });
});

afterEach(cleanup);
it('shows a correction link only when the input, selected day and authorized result agree', async () => {
  m.prepare.mockResolvedValue({view:{workDate:'2026-06-30'}});
  const page = render(await route('2026-06-30'));
  const date = screen.getByLabelText(/勤務日（日本時間）/);
  expect(screen.getByRole('link', { name: /2026-06-30 の勤務の訂正を開く/ })).toBeTruthy();
  fireEvent.change(date, { target: { value: '' } });
  expect(screen.queryByRole('link', { name: /勤務の訂正を開く/ })).toBeNull();
  fireEvent.change(date, { target: { value: '2026-06-29' } });
  expect(screen.queryByRole('link', { name: /勤務の訂正を開く/ })).toBeNull();
  expect(m.prepare).toHaveBeenCalledTimes(1);
  page.rerender(await route('2026-06-29'));
  expect(screen.queryByRole('link', { name: /勤務の訂正を開く/ })).toBeNull();
  expect(screen.getByRole('status').textContent).toContain('2026-06-29 の訂正を現在確認できません');
  page.rerender(await route('2026-06-30'));
  expect(screen.getByRole('link', { name: /2026-06-30 の勤務の訂正を開く/ })).toBeTruthy();
});
