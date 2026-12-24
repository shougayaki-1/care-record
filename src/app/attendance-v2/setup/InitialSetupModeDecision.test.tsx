// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { InitialSetupModeDecision, type SetupModeConfirmAction } from './InitialSetupModeDecision';

afterEach(cleanup);

const fixed = { organizationLabel: '合成の事業所', reviewExpiresAt: '2026-12-31T15:29:15.000Z' };

it('does not offer a button for missing compatible reauthentication', () => {
  render(<InitialSetupModeDecision decision={{ ...fixed, action: 'start' }} />);
  expect(screen.getByRole('heading', { name: '初期設定だけを開始' })).toBeTruthy();
  expect(screen.getByRole('alert').textContent).toMatch(/内容の確認のみ/);
  expect(screen.queryByRole('button')).toBeNull();
  expect(screen.queryByRole('link')).toBeNull();
  expect(screen.queryByRole('navigation')).toBeNull();
});

it.each([
  ['start', 'started', '本人確認して初期設定だけを開始', 'start-setup-only'],
  ['finish', 'finished', '本人確認して初期設定を終了', 'finish-setup-only'],
] as const)('confirms only the authorized %s and neither opens nor describes formal operations as started', async (action, result, label, intent) => {
  const confirmAction = vi.fn<SetupModeConfirmAction>().mockResolvedValue(result);
  render(<InitialSetupModeDecision decision={{ ...fixed, action }} confirmAction={confirmAction} />);
  expect(confirmAction).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText(/^現在のパスワード/), { target: { value: 'example' } });
  fireEvent.submit(screen.getByRole('button', { name: label }).closest('form')!);
  await waitFor(() => expect(screen.getByRole('status').textContent).toMatch(/通常運用は開始していません/));
  expect(confirmAction).toHaveBeenCalledTimes(1);
  expect([...confirmAction.mock.calls[0][1].keys()]).toEqual(['confirm', 'password']);
  expect(confirmAction.mock.calls[0][1].get('confirm')).toBe(intent);
  expect(screen.queryByText(/合成の事業所/)).toBeNull();
  expect(screen.queryByRole('button')).toBeNull();
});

it('reports unknown after a possible write and does not expose old office data or a replay button', async () => {
  const confirmAction = vi.fn<SetupModeConfirmAction>().mockRejectedValue(new Error('synthetic transport failure'));
  render(<InitialSetupModeDecision decision={{ ...fixed, action: 'finish' }} confirmAction={confirmAction} />);
  fireEvent.submit(screen.getByRole('button').closest('form')!);
  await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/再送せず/));
  expect(screen.queryByText(/合成の事業所/)).toBeNull();
  expect(screen.queryByRole('button')).toBeNull();
  expect(confirmAction).toHaveBeenCalledTimes(1);
});
