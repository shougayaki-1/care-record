// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import Queue from './page';

const api = vi.hoisted(() => ({ prepareResealQueue: vi.fn(), requestAttendanceReseal: vi.fn() }));
vi.mock('../../../manualRevisionServer', () => api);
vi.mock('../../../me/readSelfAttendanceWorkspace', () => ({ readSelfAttendanceActiveWorkspace: async () => ({}) }));
vi.mock('next/navigation', () => ({ notFound: () => { throw Error('not-found'); } }));

const month = '2025-04';
const a = 'fc12aa00-0000-4000-8000-000000000011';
const b = 'fc12aa00-0000-4000-8000-000000000012';
const after = 'fc12aa00-0000-4000-8000-000000000010';
const pin = { snapshot: 'synthetic' };
const page = () => Queue({ searchParams: Promise.resolve({ month, after }) });
const change = (value: string) => fireEvent.change(screen.getByLabelText(/対象月（日本時間）/), { target: { value } });
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'true');
  api.prepareResealQueue.mockResolvedValue({ cases: [
    { caseId: a, operation: 'reopen', officeLabel: '合成事業所', workerLabel: '合成甲' },
    { caseId: b, operation: 'reclose', officeLabel: '合成事業所', workerLabel: '合成乙', pin },
  ], nextCaseId: b });
});
afterEach(() => { cleanup(); vi.unstubAllEnvs(); });

it('hides old actions and pagination until the authorized month matches again', async () => {
  render(await page());
  expect(api.prepareResealQueue).toHaveBeenCalledWith('2025-04-01', after);
  expect(screen.getByRole('link', { name: '締めの解除を確認' }).getAttribute('href')).toContain(a + '?month=' + month);
  change('2025-03');
  expect(screen.queryByRole('link', { name: '締めの解除を確認' })).toBeNull();
  expect(screen.queryByRole('link', { name: '続きの担当案件を確認' })).toBeNull();
  expect(screen.queryByRole('button', { name: '締め直しの確認票を準備' })).toBeNull();
  expect(screen.getByRole('status').textContent).toContain('2025-03');
  expect(Object.fromEntries(new FormData(screen.getByRole('button', { name: '対象月の担当を確認' }).closest('form')!))).toEqual({month:'2025-03'});
  change(month);
  expect(screen.getByRole('link', { name: '続きの担当案件を確認' })).toBeTruthy();
  expect(api.prepareResealQueue).toHaveBeenCalledTimes(1);
  expect(api.requestAttendanceReseal).not.toHaveBeenCalled();
});

it('retains a one-shot receipt across local filters and discards it on a fresh read', async () => {
  let finish!: () => void;
  api.requestAttendanceReseal.mockReturnValue(new Promise(resolve => {
    finish = () => resolve({ status: 'prepared', caseId: b });
  }));
  const view = render(await page());
  click('締め直しの確認票を準備');
  click('締め解除（1件）');
  change('2025-03');
  await act(async () => finish());
  change(month);
  expect(screen.queryByRole('link', { name: '月次集計・締めの確認へ' })).toBeNull();
  click('締め直し（1件）');
  expect(screen.getByRole('link', { name: '月次集計・締めの確認へ' }).getAttribute('href')).toContain(b + '?month=' + month + '&after=' + after);
  expect(api.requestAttendanceReseal).toHaveBeenCalledExactlyOnceWith(pin);
  view.rerender(await page());
  expect(screen.queryByRole('link', { name: '月次集計・締めの確認へ' })).toBeNull();
  expect(screen.getByRole('button', { name: 'すべて（2件）' }).getAttribute('aria-pressed')).toBe('true');
});

it('routes a recovery to a new review, never directly to reseal preparation', async () => {
  api.prepareResealQueue.mockResolvedValue({ cases: [
    { caseId: a, operation: 'recover', workerLabel: '合成甲', officeLabel: '合成事業所' },
    { caseId: b, operation: 'reclose', workerLabel: '合成乙', officeLabel: '合成事業所', pin },
  ], nextCaseId: null });
  render(await page());
  click('変更の再確認（1件）');
  expect(screen.getByRole('link', { name: '締め解除後の変更を再確認' }).getAttribute('href'))
    .toBe('/app/attendance-v2/admin/closing/revisions/' + a + '?month=' + month + '&after=' + after);
  expect(screen.queryByRole('button', { name: '締め直しの確認票を準備' })).toBeNull();
  expect(api.requestAttendanceReseal).not.toHaveBeenCalled();
});
