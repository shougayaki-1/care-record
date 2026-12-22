// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  readOwnAttendanceV2Correction,
  submitOwnAttendanceV2Correction,
} from '@/features/attendance-v2/correction-review/correctionServer';
import AttendanceCorrectionReviewPage from './page';

const fakes = vi.hoisted(() => ({
  auth: vi.fn(),
  createSession: vi.fn(),
  rpc: vi.fn(),
  refresh: vi.fn(),
  notFound: vi.fn((): never => { throw new Error('synthetic_not_found'); }),
}));
vi.mock('@/utils/supabase/auth', () => ({ createSessionClient: fakes.createSession, getAuthedUser: fakes.auth }));
vi.mock('next/navigation', () => ({ notFound: fakes.notFound, useRouter: () => ({ refresh: fakes.refresh }) }));

const reviewKey = 'b0100000-0000-4000-8000-000000000001';
const otherKey = 'b0100000-0000-4000-8000-000000000002';
const requestId = 'b0100000-0000-4000-8000-000000000003';
const candidateKey = 'b0100000-0000-4000-8000-000000000004';
const review = {
  kind: 'review', reviewKey, expectedRevision: '111', modeVersion: 2, controlVersion: 16, assignmentVersion: 84, viewGrantVersion: 17,
  approveGrantVersion: 18, remandGrantVersion: 19, evidence: 'complete', state: 'pending',
  subjectLabel: 'サンプル職員', workDate: '2026-12-20',
  previousApprovedSeconds: 7200, proposedSeconds: 3600, reason: '架空の申請理由です。',
};
const owner = { kind: 'own', reviewKey, expectedRevision: '112', modeVersion: 2, controlVersion: 16, assignmentVersion: 84, grantVersion: 22 };
const ownerView = { ...owner, workDate: '2026-12-20', applicationState: 'not-submitted', candidates: [{ key: candidateKey, proposedSeconds: 3600 }] };

const params = () => ({ params: Promise.resolve({ reviewKey }) });

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'true');
  vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_CORRECTION_ENABLED', 'true');
  fakes.auth.mockResolvedValue({ id: 'synthetic-actor' });
  fakes.createSession.mockResolvedValue({ rpc: fakes.rpc });
});
afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

describe('#291 real review UI, server action and RPC adapter with synthetic authenticated transport', () => {
  it.each(['CARE_RECORD_ATTENDANCE_V2_ENABLED', 'CARE_RECORD_ATTENDANCE_V2_CORRECTION_ENABLED'])(
    'checks %s before invoking auth or the database', async flag => {
      vi.stubEnv(flag, 'false');
      await expect(AttendanceCorrectionReviewPage(params())).rejects.toThrow('synthetic_not_found');
      expect(fakes.auth).not.toHaveBeenCalled();
      expect(fakes.rpc).not.toHaveBeenCalled();
    },
  );

  it.each(['auth', 'createSession'] as const)(
    'stops starting a review read when access is stopped during %s', async barrier => {
      const switchOff = () => vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_CORRECTION_ENABLED', 'false');
      if (barrier === 'auth') fakes.auth.mockImplementationOnce(async () => {
        switchOff();
        return { id: 'synthetic-actor' };
      });
      else fakes.createSession.mockImplementationOnce(async () => {
        switchOff();
        return { rpc: fakes.rpc };
      });
      fakes.rpc.mockResolvedValueOnce({ data: review, error: null });

      await expect(AttendanceCorrectionReviewPage(params())).rejects.toThrow('synthetic_not_found');
      expect(fakes.rpc).not.toHaveBeenCalled();
      if (barrier === 'auth') expect(fakes.createSession).not.toHaveBeenCalled();
    },
  );

  it('discards a review readback resolved after stopping even with an authorized receipt', async () => {
    fakes.rpc.mockResolvedValueOnce({ data: review, error: null })
      .mockResolvedValueOnce({ data: null, error: { message: 'synthetic uncertain transport' } });
    render(await AttendanceCorrectionReviewPage(params()));
    fireEvent.click(screen.getByRole('button', { name: '承認を確認' }));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'この版を承認' })));
    fireEvent.click(screen.getByRole('button', { name: '最新状態を読み直す' }));
    expect(fakes.refresh).toHaveBeenCalledOnce();

    const started = Promise.withResolvers<void>();
    const readback = Promise.withResolvers<{ data: typeof review; error: null }>();
    fakes.rpc.mockImplementationOnce(() => {
      started.resolve();
      return readback.promise;
    });
    const refreshedPage = AttendanceCorrectionReviewPage(params());
    const stopped = expect(refreshedPage).rejects.toThrow('synthetic_not_found');
    await started.promise;
    vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'false');
    readback.resolve({ data: review, error: null });
    await stopped;
    expect(fakes.rpc.mock.calls.map(([name]) => name)).toEqual([
      'read_attendance_v2_correction', 'write_attendance_v2_correction', 'read_attendance_v2_correction',
    ]);
  });

  it('holds a sent approval as uncertain after stopping and does not retry that version', async () => {
    fakes.rpc.mockResolvedValueOnce({ data: review, error: null }).mockImplementationOnce(async (_, args) => {
      vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_CORRECTION_ENABLED', 'false');
      return { data: { status: 'confirmed', action: args.p_operation, reviewKey: args.p_review_key,
        expectedRevision: String(args.p_expected_version), assignmentVersion: args.p_assignment_version, requestId: args.p_request_id },
      error: null };
    });
    const panel = render(await AttendanceCorrectionReviewPage(params()));
    fireEvent.click(screen.getByRole('button', { name: '承認を確認' }));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'この版を承認' })));
    expect(screen.getByRole('alert').textContent).toContain('再送せず');
    expect(screen.getByRole('alert').textContent).not.toContain('この版の承認を確認しました');

    vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_CORRECTION_ENABLED', 'true');
    fireEvent.click(screen.getByRole('button', { name: '最新状態を読み直す' }));
    fakes.rpc.mockResolvedValueOnce({ data: review, error: null });
    panel.rerender(await AttendanceCorrectionReviewPage(params()));
    expect((screen.getByRole('button', { name: '承認を確認' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: '差戻しを確認' }) as HTMLButtonElement).disabled).toBe(true);
    expect(fakes.rpc.mock.calls.filter(([operation]) => operation === 'write_attendance_v2_correction')).toHaveLength(1);
  });

  it('double activation still submits one exact review command; success is the matched receipt only', async () => {
    fakes.rpc.mockResolvedValueOnce({ data: review, error: null }).mockImplementationOnce(async (_, args) => ({
      data: { status: 'confirmed', action: args.p_operation, reviewKey: args.p_review_key,
        expectedRevision: String(args.p_expected_version), assignmentVersion: args.p_assignment_version, requestId: args.p_request_id },
      error: null,
    }));
    render(await AttendanceCorrectionReviewPage(params()));
    expect(screen.getByText('2時間0分')).toBeTruthy();
    expect(screen.getByText('1時間0分')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '承認を確認' }));
    expect(fakes.rpc).toHaveBeenCalledTimes(1);
    const button = within(screen.getByRole('dialog')).getByRole('button', { name: 'この版を承認' });
    await act(async () => {
      fireEvent.click(button);
      fireEvent.click(button);
    });
    expect(screen.getByRole('alert').textContent).toContain('この版の承認を確認しました');
    expect(fakes.rpc.mock.calls).toEqual([
      ['read_attendance_v2_correction', { p_review_key: reviewKey, p_kind: 'review' }],
      ['write_attendance_v2_correction', {
        p_review_key: reviewKey, p_operation: 'approve', p_expected_version: 111, p_mode_version: 2, p_control_version: 16, p_assignment_version: 84,
        p_grant_version: 18, p_view_grant_version: 17,
        p_request_id: expect.stringMatching(/^[0-9a-f-]{36}$/), p_candidate_key: null, p_reason: null,
      }],
    ]);
  });

  it('remand uses its own grant and handles transport uncertainty without a second attempt', async () => {
    fakes.rpc.mockResolvedValueOnce({ data: { ...review, approveGrantVersion: null }, error: null })
      .mockRejectedValueOnce(new Error('synthetic uncertain transport'));
    render(await AttendanceCorrectionReviewPage(params()));
    expect(screen.queryByRole('button', { name: '承認を確認' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '差戻しを確認' }));
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.change(dialog.getByRole('textbox', { name: '差戻し理由' }), { target: { value: '架空の再確認です。' } });
    await act(async () => fireEvent.click(dialog.getByRole('button', { name: '理由を添えて差し戻す' })));
    expect(screen.getByRole('alert').textContent).toContain('再送せず');
    expect(fakes.rpc.mock.calls[1]).toMatchObject(['write_attendance_v2_correction', {
      p_operation: 'remand', p_grant_version: 19, p_view_grant_version: 17, p_reason: '架空の再確認です。',
    }]);
    expect(fakes.rpc).toHaveBeenCalledTimes(2);
  });

  it('readback hides revoked controls and does not reopen the attempted review at the same version', async () => {
    fakes.rpc.mockResolvedValueOnce({ data: review, error: null })
      .mockRejectedValueOnce(new Error('synthetic uncertain transport'));
    const panel = render(await AttendanceCorrectionReviewPage(params()));
    fireEvent.click(screen.getByRole('button', { name: '承認を確認' }));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'この版を承認' })));
    expect(screen.getByRole('alert').textContent).toContain('再送せず');
    fireEvent.click(screen.getByRole('button', { name: '最新状態を読み直す' }));
    expect(fakes.refresh).toHaveBeenCalledExactlyOnceWith();

    fakes.rpc.mockResolvedValueOnce({ data: { ...review, approveGrantVersion: null, remandGrantVersion: null }, error: null });
    panel.rerender(await AttendanceCorrectionReviewPage(params()));
    expect(screen.queryByRole('button', { name: '承認を確認' })).toBeNull();
    expect(screen.queryByRole('button', { name: '差戻しを確認' })).toBeNull();
    expect(screen.queryByText(/この版の承認を確認しました/)).toBeNull();

    fakes.rpc.mockResolvedValueOnce({ data: review, error: null });
    panel.rerender(await AttendanceCorrectionReviewPage(params()));
    expect(screen.getByText(/この版は再送せず/)).toBeTruthy();
    expect((screen.getByRole('button', { name: '承認を確認' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: '差戻しを確認' }) as HTMLButtonElement).disabled).toBe(true);
    expect(fakes.rpc.mock.calls.filter(([name]) => name === 'write_attendance_v2_correction')).toHaveLength(1);

    fakes.rpc.mockResolvedValueOnce({ data: null, error: null });
    await expect(AttendanceCorrectionReviewPage(params())).rejects.toThrow('synthetic_not_found');
  });

  it('renders a changed-source hold without submitting any decision', async () => {
    fakes.rpc.mockResolvedValueOnce({ data: {
      ...review, evidence: 'source-changed', approveGrantVersion: null, remandGrantVersion: null,
    }, error: null }).mockResolvedValueOnce({ data: { ...review, evidence: 'source-changed' }, error: null });
    render(await AttendanceCorrectionReviewPage(params()));
    expect(screen.getByRole('alert').textContent).toContain('申請の根拠となる版が変わった');
    expect(screen.queryByRole('button', { name: '承認を確認' })).toBeNull();
    expect(screen.queryByRole('button', { name: '差戻しを確認' })).toBeNull();
    await expect(AttendanceCorrectionReviewPage(params())).rejects.toThrow('synthetic_not_found');
    expect(fakes.rpc.mock.calls.every(([operation]) => operation === 'read_attendance_v2_correction')).toBe(true);
  });

  it('withholds missing, wrong-target or overbroad review payloads', async () => {
    for (const data of [null, { ...review, reviewKey: otherKey }, { ...review, privatePayroll: 'do not deliver' }]) {
      fakes.rpc.mockResolvedValueOnce({ data, error: null });
      await expect(AttendanceCorrectionReviewPage(params())).rejects.toThrow('synthetic_not_found');
    }
    expect(fakes.rpc.mock.calls.every(([operation]) => operation === 'read_attendance_v2_correction')).toBe(true);
  });

  it('binds owner requests to the separate grant and server precomputed candidate; never accepts browser seconds', async () => {
    fakes.rpc.mockResolvedValueOnce({ data: ownerView, error: null })
      .mockResolvedValueOnce({ data: { status: 'confirmed', action: 'request-own-correction',
        reviewKey, expectedRevision: '112', assignmentVersion: 84, requestId }, error: null });
    const view = await readOwnAttendanceV2Correction(reviewKey);
    if (!view) throw new Error('missing synthetic owner evidence');
    const { kind, expectedRevision, modeVersion, controlVersion, assignmentVersion, grantVersion } = view;
    const binding = { reviewKey, kind, expectedRevision, modeVersion, controlVersion, assignmentVersion, grantVersion };
    const command = { reviewKey, expectedRevision: '112', requestId, action: 'request-own-correction', candidateKey,
      reason: '架空の勤怠訂正です。' } as const;
    const untrustedExtra = { ...command, totalSeconds: 7200 };
    await expect(submitOwnAttendanceV2Correction(binding, untrustedExtra)).resolves.toEqual({ status: 'unavailable' });
    expect(fakes.rpc).toHaveBeenCalledTimes(1);
    await expect(submitOwnAttendanceV2Correction(binding, command)).resolves.toMatchObject({ status: 'confirmed', action: command.action });
    expect(fakes.rpc.mock.calls[1]).toEqual(['write_attendance_v2_correction', {
      p_review_key: reviewKey, p_operation: command.action, p_expected_version: 112, p_mode_version: 2, p_control_version: 16, p_assignment_version: 84,
      p_grant_version: 22, p_view_grant_version: null, p_request_id: requestId, p_candidate_key: candidateKey, p_reason: command.reason,
    }]);
  });
});
