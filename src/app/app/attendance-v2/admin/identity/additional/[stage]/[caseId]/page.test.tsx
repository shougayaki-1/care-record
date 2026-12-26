// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import AdditionalIdentityStage from './page';

vi.mock('@/features/attendance-v2/access/runtimeSwitch', () => ({ isAttendanceV2RuntimePermitted: () => true }));
vi.mock('@/utils/supabase/auth', () => ({ createSessionClient: vi.fn() }));
vi.mock('@/utils/supabase/reauth', () => ({ issueAttendanceV2IdentitySetupDecisionReauth: vi.fn() }));
vi.mock('../../../../../me/readSelfAttendanceWorkspace', () => ({ readSelfAttendanceActiveWorkspace: vi.fn() }));
vi.mock('../../additionalIdentityWeb', () => ({
  readStage: async () => ({
    canConfirm: true, pin: {},
    view: { stage: 'sign', state: 'ready', operation: 'register', legacyStaffDisplay: '合成職員',
      effectiveFrom: '2099-01-01', effectiveUntil: '2099-01-31' },
  }),
  confirmStage: async () => 'unknown',
  readStageReceipt: async () => 'recorded',
}));

afterEach(cleanup);

it('drops password and local receipt on each fresh render of the same case URL', async () => {
  const open = () => AdditionalIdentityStage({ params: Promise.resolve({
    stage: 'sign', caseId: 'ffff4242-4242-4242-8242-000000000004',
  }) });
  const password = () => screen.getByLabelText<HTMLInputElement>(/現在のパスワード/);
  const { rerender } = render(await open());
  fireEvent.change(password(), { target: { value: '合成専用' } });
  expect(password().value).toBe('合成専用');
  rerender(await open());
  expect(password().value).toBe('');
  fireEvent.change(password(), { target: { value: '合成専用' } });
  fireEvent.click(screen.getByRole('button', { name: '本人確認して雇用主側の署名を記録' }));
  fireEvent.click(await screen.findByRole('button', { name: '雇用主側の署名の記録状況を確認' }));
  await screen.findByRole('status');
  rerender(await open());
  expect(screen.queryByRole('status')).toBeNull();
  expect(password().value).toBe('');
});
