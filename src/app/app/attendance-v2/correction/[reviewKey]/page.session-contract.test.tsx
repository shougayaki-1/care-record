// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import OwnAttendanceCorrectionPage from './page';

const fakes = vi.hoisted(() => ({
  auth: vi.fn(), createSession: vi.fn(), rpc: vi.fn(), refresh: vi.fn(),
  notFound: vi.fn((): never => { throw new Error('synthetic_not_found'); }),
}));
vi.mock('@/utils/supabase/auth', () => ({ createSessionClient: fakes.createSession, getAuthedUser: fakes.auth }));
vi.mock('next/navigation', () => ({ notFound: fakes.notFound, useRouter: () => ({ refresh: fakes.refresh }) }));

const reviewKey = 'b0190000-0000-4000-8000-000000000001';
const candidateKey = 'b0190000-0000-4000-8000-000000000002';
const secondCandidate = 'b0190000-0000-4000-8000-000000000003';
const view = {
  kind: 'own', reviewKey, expectedRevision: '421', modeVersion: 42, controlVersion: 55, assignmentVersion: 67, grantVersion: 72,
  workDate: '2026-12-20', applicationState: 'not-submitted', candidates: [{ key: candidateKey, proposedSeconds: 3600 }],
};
const route = () => OwnAttendanceCorrectionPage({ params: Promise.resolve({ reviewKey }) });

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'true');
  vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_CORRECTION_ENABLED', 'true');
  fakes.auth.mockResolvedValue({ id: 'synthetic-own-actor' });
  fakes.createSession.mockResolvedValue({ rpc: fakes.rpc });
});
afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

function enterReason() {
  fireEvent.change(screen.getByRole('textbox', { name: '訂正理由' }), { target: { value: '架空の訂正理由です。' } });
}

describe('#291 native own correction route through the actual Action and RPC adapter', () => {
  it('cannot send anything when the producer has supplied no eligible candidate', async () => {
    fakes.rpc.mockResolvedValueOnce({ data: { ...view, candidates: [] }, error: null });
    render(await route());
    expect(screen.getByText(/訂正候補がまだ準備/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: '申請を確認' })).toBeNull();
    expect(fakes.rpc.mock.calls).toEqual([['read_attendance_v2_correction', { p_review_key: reviewKey, p_kind: 'own' }]]);
  });

  it('requires the affirmative owner scope and withholds ambiguous indistinguishable proposals', async () => {
    fakes.rpc.mockResolvedValueOnce({ data: null, error: null })
      .mockResolvedValueOnce({ data: { ...view, candidates: [...view.candidates, { key: secondCandidate, proposedSeconds: 3600 }] }, error: null });
    await expect(route()).rejects.toThrow('synthetic_not_found');
    await expect(route()).rejects.toThrow('synthetic_not_found');
    expect(fakes.rpc.mock.calls.every(([op]) => op === 'read_attendance_v2_correction')).toBe(true);
  });

  it.each(['not-submitted', 'pending', 'approved', 'returned'] as const)('shows only the owner application state: %s', async state => {
    fakes.rpc.mockResolvedValueOnce({ data: { ...view, applicationState: state, candidates: [] }, error: null });
    render(await route());
    const labels = { 'not-submitted': '未申請', pending: '審査待ち', approved: '申請承認済み（勤怠の確定とは別）', returned: '差戻し済み' };
    expect(screen.getByText('前回読込時の申請状況：' + labels[state])).toBeTruthy();
    expect(screen.queryByRole('button', { name: '申請を確認' })).toBeNull();
    expect(screen.queryByText(/申請理由|対象職員/)).toBeNull();
    expect(fakes.rpc.mock.calls).toEqual([['read_attendance_v2_correction', { p_review_key: reviewKey, p_kind: 'own' }]]);
  });

  it('does not expose a candidate on a malformed authoritative pending payload', async () => {
    fakes.rpc.mockResolvedValueOnce({ data: { ...view, applicationState: 'pending' }, error: null })
      .mockResolvedValueOnce({ data: { ...view, applicationState: 'approved', approvedSeconds: 7200 }, error: null });
    await expect(route()).rejects.toThrow('synthetic_not_found');
    await expect(route()).rejects.toThrow('synthetic_not_found');
    expect(fakes.rpc.mock.calls.every(([op]) => op === 'read_attendance_v2_correction')).toBe(true);
  });

  it.each(['auth', 'createSession'] as const)(
    'does not dispatch an owner request when stopped during %s', async barrier => {
      fakes.rpc.mockResolvedValueOnce({ data: view, error: null });
      render(await route());
      enterReason();
      fireEvent.click(screen.getByRole('button', { name: '申請を確認' }));
      if (barrier === 'auth') fakes.auth.mockImplementationOnce(async () => {
        vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'false');
        return { id: 'synthetic-own-actor' };
      });
      else fakes.createSession.mockImplementationOnce(async () => {
        vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_CORRECTION_ENABLED', 'false');
        return { rpc: fakes.rpc };
      });

      await act(async () => fireEvent.click(screen.getByRole('button', { name: 'この版を申請' })));
      expect(screen.getByRole('alert').textContent).not.toContain('この版の訂正を申請しました');
      expect(fakes.rpc.mock.calls).toEqual([['read_attendance_v2_correction', { p_review_key: reviewKey, p_kind: 'own' }]]);
      if (barrier === 'auth') expect(fakes.createSession).toHaveBeenCalledTimes(1);
    },
  );

  it('sends one pinned owner request without passing contact details or browser durations', async () => {
    fakes.rpc.mockResolvedValueOnce({ data: view, error: null }).mockImplementationOnce(async (_, args) => ({
      data: { status: 'confirmed', reviewKey: args.p_review_key, expectedRevision: String(args.p_expected_version),
        action: args.p_operation, assignmentVersion: args.p_assignment_version, requestId: args.p_request_id },
      error: null,
    }));
    render(await route());
    expect(screen.getByText('実働候補：1時間0分')).toBeTruthy();
    expect((screen.getByRole('button', { name: '申請を確認' }) as HTMLButtonElement).disabled).toBe(true);
    enterReason();
    fireEvent.click(screen.getByRole('button', { name: '申請を確認' }));
    expect(fakes.rpc).toHaveBeenCalledTimes(1);
    const send = within(screen.getByRole('dialog', { name: 'この訂正を申請しますか？' }))
      .getByRole('button', { name: 'この版を申請' });
    await act(async () => { fireEvent.click(send); fireEvent.click(send); });
    expect(fakes.rpc.mock.calls[1]).toEqual(['write_attendance_v2_correction', {
      p_review_key: reviewKey, p_operation: 'request-own-correction', p_expected_version: 421, p_mode_version: 42,
      p_control_version: 55, p_assignment_version: 67, p_grant_version: 72, p_view_grant_version: null,
      p_request_id: expect.stringMatching(/^[0-9a-f-]{36}$/), p_candidate_key: candidateKey, p_reason: '架空の訂正理由です。',
    }]);
    expect(fakes.rpc).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('alert').textContent).toContain('承認はまだ行われていません');
  });

  it('does not accept a receipt for a different assignment generation even with the same case and request', async () => {
    fakes.rpc.mockResolvedValueOnce({ data: view, error: null }).mockImplementationOnce(async (_, args) => ({
      data: { status: 'confirmed', reviewKey: args.p_review_key, expectedRevision: String(args.p_expected_version),
        action: args.p_operation, assignmentVersion: 68, requestId: args.p_request_id },
      error: null,
    }));
    render(await route());
    enterReason();
    fireEvent.click(screen.getByRole('button', { name: '申請を確認' }));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'この版を申請' })));
    expect(screen.getByRole('alert').textContent).toContain('再送せず');
    expect(screen.queryByText(/この版の訂正を申請しました/)).toBeNull();
  });

  it('readback requests only the current owner page and does not unlock the same version after uncertainty', async () => {
    fakes.rpc.mockResolvedValueOnce({ data: view, error: null })
      .mockResolvedValueOnce({ data: null, error: { message: 'synthetic uncertain transport' } });
    const panel = render(await route());
    enterReason();
    fireEvent.click(screen.getByRole('button', { name: '申請を確認' }));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'この版を申請' })));
    expect(screen.getByRole('alert').textContent).toContain('再送せず');
    fireEvent.click(screen.getByRole('button', { name: '最新状態を読み直す' }));
    expect(fakes.refresh).toHaveBeenCalledExactlyOnceWith();

    // Render the returned server tree with the same version in place; the
    // Next router is the only stubbed part of the readback interaction.
    fakes.rpc.mockResolvedValueOnce({ data: view, error: null });
    panel.rerender(await route());
    expect((screen.getByRole('button', { name: '申請を確認' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: '申請を確認' }));
    expect(fakes.rpc.mock.calls.map(([name]) => name)).toEqual([
      'read_attendance_v2_correction', 'write_attendance_v2_correction', 'read_attendance_v2_correction',
    ]);

    fakes.rpc.mockResolvedValueOnce({ data: { ...view, expectedRevision: '422', applicationState: 'pending', candidates: [] }, error: null });
    panel.rerender(await route());
    expect(screen.getByText('前回読込時の申請状況：審査待ち')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '申請を確認' })).toBeNull();
    expect(screen.queryByText(/この版の訂正を申請しました/)).toBeNull();
    fakes.rpc.mockResolvedValueOnce({ data: null, error: null });
    await expect(route()).rejects.toThrow('synthetic_not_found');
    expect(fakes.rpc.mock.calls.filter(([name]) => name === 'write_attendance_v2_correction')).toHaveLength(1);
  });

  it('asks for a clear choice and never automatically retries an uncertain receipt', async () => {
    fakes.rpc.mockResolvedValueOnce({ data: { ...view, candidates: [...view.candidates, { key: secondCandidate, proposedSeconds: 7200 }] }, error: null })
      .mockResolvedValueOnce({ data: null, error: { message: 'synthetic uncertain transport' } });
    render(await route());
    enterReason();
    expect((screen.getByRole('button', { name: '申請を確認' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('radio', { name: '候補 2：2時間0分' }));
    fireEvent.click(screen.getByRole('button', { name: '申請を確認' }));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'この版を申請' })));
    expect(screen.getByRole('alert').textContent).toContain('再送せず');
    fireEvent.click(screen.getByRole('button', { name: '申請を確認' }));
    expect(fakes.rpc).toHaveBeenCalledTimes(2);
    expect(fakes.rpc.mock.calls[1][1]).toMatchObject({ p_candidate_key: secondCandidate });
  });
});
