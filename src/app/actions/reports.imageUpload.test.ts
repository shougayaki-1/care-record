import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ExpectedActionError } from '@/utils/errors';
import { logError, logWarn } from '@/utils/log';
import { getReportImageUploadReviewCount, uploadReportImage } from './reports';

const mocks = vi.hoisted(() => ({
  assertRecordPermission: vi.fn(),
  createSessionClient: vi.fn(),
  getAuthedUser: vi.fn(),
  recordAuditEvent: vi.fn(),
  sanitizeUploadedImage: vi.fn(),
  findReport: vi.fn(),
  rpc: vi.fn(),
  upload: vi.fn(),
  insert: vi.fn(),
  insertOne: vi.fn(),
  readImage: vi.fn(),
  countImages: vi.fn(),
  selectMetadata: vi.fn(),
  filterMetadata: vi.fn(),
  remove: vi.fn(),
  selectBucket: vi.fn(),
  from: vi.fn(),
}));

vi.mock('@/utils/supabase/auth', () => ({
  assertRecordPermission: mocks.assertRecordPermission,
  createSessionClient: mocks.createSessionClient,
  getAuthedUser: mocks.getAuthedUser,
}));
vi.mock('@/utils/supabase/audit', () => ({ recordAuditEvent: mocks.recordAuditEvent }));
vi.mock('@/utils/uploadSecurity', () => ({ sanitizeUploadedImage: mocks.sanitizeUploadedImage }));
vi.mock('@/utils/log', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/utils/log')>(),
  logError: vi.fn(),
  logWarn: vi.fn(),
}));

const organizationId = 'synthetic-org';
const reportId = 'synthetic-report';
const userId = 'synthetic-user';
const sessionId = 'synthetic-session';
const reservationId = '00000000-0000-4000-8000-000000000013';
const storedImageId = '00000000-0000-4000-8000-000000000014';
const recoveredImageId = '00000000-0000-4000-8000-000000000015';
const storagePath = `${organizationId}/${reportId}/${reservationId}.webp`;
// storage-js adds the local path and maps the server's Id and Key to these fields.
const storageReceipt = {
  id: '00000000-0000-4000-8000-000000000016',
  path: storagePath,
  fullPath: `report-images/${storagePath}`,
};
const processedBytes = Buffer.from([17, 23, 42]);

function input(): { file: File; formData: FormData } {
  // The real decoder has its own unit suite. This fixture only exercises the server action's handoff.
  const file = new File([new Uint8Array([1, 2, 3, 4])], 'fixture.png', { type: 'image/png' });
  const formData = new FormData();
  formData.set('organizationId', organizationId);
  formData.set('reportId', reportId);
  formData.set('file', file);
  return { file, formData };
}

function expectFailureDiagnostic(phase: string, outcome: 'rejected' | 'failed' | 'outcome_unknown') {
  const calls = (logger: typeof logError) => (
    vi.mocked(logger).mock.calls.filter(([name]) => name === 'report_image_upload_failed')
  );
  expect(calls(outcome === 'rejected' ? logWarn : logError)).toEqual([
    ['report_image_upload_failed', { phase, outcome }],
  ]);
  expect(calls(outcome === 'rejected' ? logError : logWarn)).toEqual([]);
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.assertRecordPermission.mockResolvedValue({ userId });
  mocks.getAuthedUser.mockResolvedValue({ id: userId, sessionId });
  mocks.findReport.mockResolvedValue({ data: { id: reportId, status: 'draft' }, error: null });
  const reportQuery = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    is: vi.fn().mockReturnThis(),
    maybeSingle: mocks.findReport,
  };
  mocks.insertOne.mockResolvedValue({ data: { id: storedImageId }, error: null });
  mocks.insert.mockReturnValue({
    select: vi.fn().mockReturnValue({ single: mocks.insertOne }),
  });
  mocks.readImage.mockResolvedValue({ data: null, error: null });
  const metadataQuery = { eq: mocks.filterMetadata, maybeSingle: mocks.readImage };
  mocks.filterMetadata.mockReturnValue(metadataQuery);
  mocks.countImages.mockResolvedValue({ count: 0, error: null });
  mocks.selectMetadata.mockImplementation((columns: string, options?: { head?: boolean }) => (
    columns === 'id' && options?.head ? { eq: mocks.countImages } : metadataQuery
  ));
  mocks.from.mockImplementation((table: string) => {
    if (table === 'reports') return reportQuery;
    if (table === 'report_images') return { insert: mocks.insert, select: mocks.selectMetadata };
    throw new Error('Unexpected table in image upload fixture');
  });
  mocks.rpc.mockImplementation(async (name: string) => ({
    data: name === 'reserve_report_image_upload' ? reservationId : null, error: null,
  }));
  mocks.upload.mockResolvedValue({ data: storageReceipt, error: null });
  mocks.selectBucket.mockReturnValue({ upload: mocks.upload, remove: mocks.remove });
  mocks.createSessionClient.mockResolvedValue({
    from: mocks.from, rpc: mocks.rpc, storage: { from: mocks.selectBucket },
  });
  mocks.sanitizeUploadedImage.mockResolvedValue({ bytes: processedBytes, contentType: 'image/webp', extension: 'webp' });
});

describe('report image upload action handoff', () => {
  it('passes only processed bytes to Storage and uses the same path for metadata', async () => {
    const { file, formData } = input();
    await expect(uploadReportImage(formData)).resolves.toEqual({
      ok: true, data: { success: true, imageId: storedImageId },
    });

    expect(logError).not.toHaveBeenCalled();
    expect(logWarn).not.toHaveBeenCalled();
    expect(mocks.assertRecordPermission).toHaveBeenCalledWith(organizationId, 'edit', { reportId });
    expect(mocks.sanitizeUploadedImage).toHaveBeenCalledOnce();
    expect(await (mocks.sanitizeUploadedImage.mock.calls[0][0] as File).arrayBuffer()).toEqual(await file.arrayBuffer());
    expect(mocks.selectBucket).toHaveBeenCalledWith('report-images');
    expect(mocks.upload).toHaveBeenCalledOnce();
    const [path, bytes, options] = mocks.upload.mock.calls[0];
    expect(path).toBe(storagePath);
    expect(mocks.readImage).not.toHaveBeenCalled();
    expect(mocks.assertRecordPermission).toHaveBeenCalledOnce();
    expect(bytes).toBe(processedBytes);
    expect(Buffer.from(await file.arrayBuffer())).not.toEqual(bytes);
    expect(options).toEqual({ contentType: 'image/webp', upsert: false, cacheControl: '0' });
    expect(mocks.insert).toHaveBeenCalledWith({ report_id: reportId, storage_path: path });
    expect(mocks.rpc).toHaveBeenNthCalledWith(1, 'reserve_report_image_upload', { p_report_id: reportId });
    expect(mocks.rpc).toHaveBeenNthCalledWith(2, 'finish_report_image_upload', {
      p_reservation_id: reservationId, p_completed: true,
    });
    expect(mocks.recordAuditEvent).toHaveBeenCalledWith({
      organizationId, actorId: userId, action: 'report_image.upload', resourceType: 'report', resourceId: reportId, sessionId,
      details: { imageId: storedImageId, originalContentType: 'image/png', storedContentType: 'image/webp', originalSize: file.size, storedSize: processedBytes.length },
    });
  });

  it('reports the request stage when the form does not contain an image', async () => {
    await expect(uploadReportImage(new FormData())).resolves.toMatchObject({
      ok: false, error: { code: 'VALIDATION_ERROR' },
    });
    expectFailureDiagnostic('request', 'rejected');
    expect(mocks.assertRecordPermission).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('reports the authorization stage for an ordinary, inactive session', async () => {
    mocks.assertRecordPermission.mockRejectedValueOnce(new ExpectedActionError('SESSION_EXPIRED', '再度ログインしてください'));
    await expect(uploadReportImage(input().formData)).resolves.toMatchObject({
      ok: false, error: { code: 'SESSION_EXPIRED' },
    });
    expectFailureDiagnostic('authorization', 'rejected');
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('reports the reservation stage without entering the decoder on a known quota rejection', async () => {
    mocks.rpc.mockResolvedValueOnce({
      data: null,
      error: { code: 'P0001', message: 'report_image_limit_exceeded' },
    });
    await expect(uploadReportImage(input().formData)).resolves.toMatchObject({
      ok: false, error: { code: 'VALIDATION_ERROR' },
    });
    expectFailureDiagnostic('reservation', 'rejected');
    expect(mocks.sanitizeUploadedImage).not.toHaveBeenCalled();
    expect(mocks.upload).not.toHaveBeenCalled();
    expect(mocks.rpc).toHaveBeenCalledOnce();
  });

  it('reports a fixed unexpected reservation failure without inferring a Storage error', async () => {
    mocks.rpc.mockResolvedValueOnce({ data: null, error: null });
    await expect(uploadReportImage(input().formData)).resolves.toMatchObject({
      ok: false, error: { code: 'UNEXPECTED_ERROR' },
    });
    expectFailureDiagnostic('reservation', 'failed');
    expect(mocks.sanitizeUploadedImage).not.toHaveBeenCalled();
    expect(mocks.upload).not.toHaveBeenCalled();
    expect(mocks.rpc).toHaveBeenCalledOnce();
  });

  it('cancels a reservation without touching Storage or metadata on an ordinary decoder rejection', async () => {
    mocks.sanitizeUploadedImage.mockRejectedValue(new ExpectedActionError('VALIDATION_ERROR', '画像を確認してください'));
    await expect(uploadReportImage(input().formData)).resolves.toMatchObject({
      ok: false, error: { code: 'VALIDATION_ERROR' },
    });

    expectFailureDiagnostic('image_processing', 'rejected');
    expect(mocks.selectBucket).not.toHaveBeenCalled();
    expect(mocks.upload).not.toHaveBeenCalled();
    expect(mocks.insert).not.toHaveBeenCalled();
    expect(mocks.recordAuditEvent).not.toHaveBeenCalled();
    expect(mocks.rpc).toHaveBeenNthCalledWith(2, 'finish_report_image_upload', {
      p_reservation_id: reservationId, p_completed: false,
    });
  });

  it('preserves the decoder rejection if the pre-write reservation cancellation is unconfirmed', async () => {
    mocks.sanitizeUploadedImage.mockRejectedValue(new ExpectedActionError('VALIDATION_ERROR', '画像を確認してください'));
    mocks.rpc.mockResolvedValueOnce({ data: reservationId, error: null })
      .mockRejectedValueOnce(new Error('fixture-cancel-unavailable'));

    await expect(uploadReportImage(input().formData)).resolves.toMatchObject({
      ok: false, error: { code: 'VALIDATION_ERROR' },
    });
    expect(mocks.rpc).toHaveBeenCalledTimes(2);
    expect(mocks.upload).not.toHaveBeenCalled();
    expect(mocks.remove).not.toHaveBeenCalled();
    expect(JSON.stringify(vi.mocked(logError).mock.calls)).not.toContain('fixture-cancel-unavailable');
  });

  it('keeps the original validation result when the fixed warning sink throws', async () => {
    mocks.sanitizeUploadedImage.mockRejectedValue(new ExpectedActionError('VALIDATION_ERROR', '画像を確認してください'));
    vi.mocked(logWarn).mockImplementationOnce(() => { throw new Error('fixture-warn-sink-unavailable'); });

    await expect(uploadReportImage(input().formData)).resolves.toEqual({
      ok: false, error: { code: 'VALIDATION_ERROR', message: '画像を確認してください' },
    });
    expectFailureDiagnostic('image_processing', 'rejected');
    expect(mocks.rpc).toHaveBeenCalledTimes(2);
    expect(mocks.rpc).toHaveBeenNthCalledWith(2, 'finish_report_image_upload', {
      p_reservation_id: reservationId, p_completed: false,
    });
    expect(mocks.upload).not.toHaveBeenCalled();
    expect(mocks.insert).not.toHaveBeenCalled();
    expect(mocks.recordAuditEvent).not.toHaveBeenCalled();
    expect(mocks.remove).not.toHaveBeenCalled();
  });

  it('keeps the post-write uncertainty result when the fixed error sink throws', async () => {
    mocks.upload.mockRejectedValueOnce(new Error('fixture-storage-unavailable'));
    vi.mocked(logError).mockImplementationOnce(() => { throw new Error('fixture-error-sink-unavailable'); });

    await expect(uploadReportImage(input().formData)).resolves.toEqual({
      ok: false, error: {
        code: 'UPLOAD_OUTCOME_UNKNOWN',
        message: '画像の保存結果を確認できませんでした。再送の前に画像一覧を確認してください。',
      },
    });
    expectFailureDiagnostic('storage', 'outcome_unknown');
    expect(mocks.upload).toHaveBeenCalledOnce();
    expect(mocks.insert).not.toHaveBeenCalled();
    expect(mocks.readImage).not.toHaveBeenCalled();
    expect(mocks.recordAuditEvent).not.toHaveBeenCalled();
    expect(mocks.remove).not.toHaveBeenCalled();
    expect(mocks.rpc).toHaveBeenCalledOnce();
  });

  it('keeps the original validation result when the uncertain cancellation diagnostic sink throws', async () => {
    mocks.sanitizeUploadedImage.mockRejectedValue(new ExpectedActionError('VALIDATION_ERROR', '画像を確認してください'));
    mocks.rpc.mockResolvedValueOnce({ data: reservationId, error: null })
      .mockRejectedValueOnce(new Error('fixture-cancel-unavailable'));
    vi.mocked(logError).mockImplementationOnce(() => { throw new Error('fixture-error-sink-unavailable'); });

    await expect(uploadReportImage(input().formData)).resolves.toEqual({
      ok: false, error: { code: 'VALIDATION_ERROR', message: '画像を確認してください' },
    });
    expect(logError).toHaveBeenCalledExactlyOnceWith('report_image_reservation_cancel_not_confirmed');
    expectFailureDiagnostic('image_processing', 'rejected');
    expect(mocks.rpc).toHaveBeenCalledTimes(2);
    expect(mocks.upload).not.toHaveBeenCalled();
    expect(mocks.insert).not.toHaveBeenCalled();
    expect(mocks.recordAuditEvent).not.toHaveBeenCalled();
    expect(mocks.remove).not.toHaveBeenCalled();
  });

  it.each(['returned SDK rejection', 'transport rejection', 'missing success receipt'])(
    'holds the reservation without metadata, audit, deletion or a retry prompt after %s', async outcome => {
      if (outcome === 'returned SDK rejection') {
        mocks.upload.mockResolvedValue({ data: null, error: new Error('fixture-private-provider-detail') });
      } else if (outcome === 'transport rejection') {
        mocks.upload.mockRejectedValue(new Error('fixture-private-provider-detail'));
      } else {
        mocks.upload.mockResolvedValue({ data: null, error: null });
      }

      await expect(uploadReportImage(input().formData)).resolves.toEqual({
        ok: false, error: {
          code: 'UPLOAD_OUTCOME_UNKNOWN',
          message: '画像の保存結果を確認できませんでした。再送の前に画像一覧を確認してください。',
        },
      });
      expect(mocks.upload).toHaveBeenCalledOnce();
      expect(mocks.insert).not.toHaveBeenCalled();
      expect(mocks.readImage).not.toHaveBeenCalled();
      expect(mocks.recordAuditEvent).not.toHaveBeenCalled();
      expect(mocks.remove).not.toHaveBeenCalled();
      expect(mocks.rpc).toHaveBeenCalledOnce();
      expectFailureDiagnostic('storage', 'outcome_unknown');
    },
  );

  it.each([
    ['a missing Key', undefined],
    ['a bucketless Key', storagePath],
    ['a different object Key', `${storageReceipt.fullPath}.other`],
    ['a malformed Key', { path: storageReceipt.fullPath }],
  ])('requires a confirmed server object Key even if the SDK echoes path (%s)', async (_kind, fullPath) => {
    mocks.upload.mockResolvedValueOnce({ data: { ...storageReceipt, fullPath }, error: null });
    await expect(uploadReportImage(input().formData)).resolves.toMatchObject({
      ok: false, error: { code: 'UPLOAD_OUTCOME_UNKNOWN' },
    });
    expectFailureDiagnostic('storage', 'outcome_unknown');
    expect(mocks.upload).toHaveBeenCalledOnce();
    expect(mocks.insert).not.toHaveBeenCalled();
    expect(mocks.readImage).not.toHaveBeenCalled();
    expect(mocks.recordAuditEvent).not.toHaveBeenCalled();
    expect(mocks.remove).not.toHaveBeenCalled();
    expect(mocks.rpc).toHaveBeenCalledOnce();
  });

  it('finishes the same reservation if the metadata response is lost but its exact row is visible', async () => {
    mocks.insertOne.mockRejectedValue(new Error('fixture-response-lost'));
    mocks.readImage.mockResolvedValue({ data: { id: recoveredImageId }, error: null });

    await expect(uploadReportImage(input().formData)).resolves.toEqual({
      ok: true, data: { success: true, imageId: recoveredImageId },
    });
    expect(mocks.assertRecordPermission).toHaveBeenCalledTimes(2);
    expect(mocks.selectMetadata).toHaveBeenCalledWith('id');
    expect(mocks.filterMetadata.mock.calls).toEqual([['report_id', reportId], ['storage_path', storagePath]]);
    expect(mocks.upload).toHaveBeenCalledOnce();
    expect(mocks.insert).toHaveBeenCalledOnce();
    expect(mocks.remove).not.toHaveBeenCalled();
    expect(mocks.rpc).toHaveBeenNthCalledWith(2, 'finish_report_image_upload', {
      p_reservation_id: reservationId, p_completed: true,
    });
    expect(mocks.recordAuditEvent).toHaveBeenCalledOnce();
    expect(mocks.recordAuditEvent).toHaveBeenCalledWith(expect.objectContaining({
      action: 'report_image.upload', details: expect.objectContaining({ imageId: recoveredImageId }),
    }));
  });

  it.each([null, new Error('fixture-readback-unavailable')])(
    'does not finalize, cancel or delete if metadata has no visible confirmed reference (%s)', async readbackError => {
      mocks.insertOne.mockResolvedValue({ data: null, error: new Error('fixture-insert-unconfirmed') });
      mocks.readImage.mockResolvedValue({ data: null, error: readbackError });
      await expect(uploadReportImage(input().formData)).resolves.toMatchObject({
        ok: false, error: { code: 'UPLOAD_OUTCOME_UNKNOWN' },
      });
      expect(mocks.readImage).toHaveBeenCalledOnce();
      expect(mocks.rpc).toHaveBeenCalledOnce();
      expect(mocks.recordAuditEvent).not.toHaveBeenCalled();
      expect(mocks.remove).not.toHaveBeenCalled();
      expect(JSON.stringify(vi.mocked(logError).mock.calls)).not.toContain('fixture-insert-unconfirmed');
      expect(JSON.stringify(vi.mocked(logError).mock.calls)).not.toContain('fixture-readback-unavailable');
    },
  );

  it.each(['multiple rows', 'missing id', 'invalid id'])(
    'does not finalize after metadata read-back has %s', async kind => {
      mocks.insertOne.mockResolvedValue({ data: { id: '' }, error: null });
      const result = kind === 'multiple rows'
        ? { data: null, error: { code: 'PGRST116', message: 'fixture-multiple-rows' } }
        : { data: kind === 'missing id' ? {} : { id: 'not-a-uuid' }, error: null };
      mocks.readImage.mockResolvedValue(result);
      await expect(uploadReportImage(input().formData)).resolves.toMatchObject({
        ok: false, error: { code: 'UPLOAD_OUTCOME_UNKNOWN' },
      });
      expectFailureDiagnostic('metadata', 'outcome_unknown');
      expect(mocks.upload).toHaveBeenCalledOnce();
      expect(mocks.insert).toHaveBeenCalledOnce();
      expect(mocks.readImage).toHaveBeenCalledOnce();
      expect(mocks.rpc).toHaveBeenCalledOnce();
      expect(mocks.recordAuditEvent).not.toHaveBeenCalled();
      expect(mocks.remove).not.toHaveBeenCalled();
    },
  );

  it.each(['approved', 'no longer accessible', 'changed actor'])(
    'does not finalize a recovered reference if a record is %s before edit recheck', async state => {
      mocks.findReport.mockResolvedValueOnce({ data: { id: reportId, status: 'draft' }, error: null });
      if (state === 'changed actor') {
        mocks.assertRecordPermission.mockResolvedValueOnce({ userId })
          .mockResolvedValueOnce({ userId: 'another-synthetic-user' });
      } else {
        mocks.findReport.mockResolvedValueOnce({ data: state === 'approved' ? { id: reportId, status: state } : null, error: null });
      }
      mocks.insertOne.mockResolvedValue({ data: null, error: null });
      mocks.readImage.mockResolvedValue({ data: { id: recoveredImageId }, error: null });
      await expect(uploadReportImage(input().formData)).resolves.toMatchObject({
        ok: false, error: { code: 'UPLOAD_OUTCOME_UNKNOWN' },
      });
      expectFailureDiagnostic('edit_recheck', 'outcome_unknown');
      expect(mocks.rpc).toHaveBeenCalledOnce();
      expect(mocks.recordAuditEvent).not.toHaveBeenCalled();
      expect(mocks.remove).not.toHaveBeenCalled();
    },
  );

  it('does not finalize a visible row when ordinary edit access has since been lost', async () => {
    mocks.insertOne.mockResolvedValue({ data: null, error: new Error('fixture-insert-unconfirmed') });
    mocks.readImage.mockResolvedValue({ data: { id: recoveredImageId }, error: null });
    mocks.assertRecordPermission.mockResolvedValueOnce({ userId })
      .mockRejectedValueOnce(new ExpectedActionError('FORBIDDEN', '編集できません'));

    await expect(uploadReportImage(input().formData)).resolves.toMatchObject({
      ok: false, error: { code: 'UPLOAD_OUTCOME_UNKNOWN' },
    });
    expectFailureDiagnostic('edit_recheck', 'outcome_unknown');
    expect(mocks.assertRecordPermission).toHaveBeenCalledTimes(2);
    expect(mocks.rpc).toHaveBeenCalledOnce();
    expect(mocks.recordAuditEvent).not.toHaveBeenCalled();
    expect(mocks.remove).not.toHaveBeenCalled();
  });

  it('leaves confirmed metadata intact if the completion marker is unconfirmed', async () => {
    mocks.rpc.mockResolvedValueOnce({ data: reservationId, error: null })
      .mockResolvedValueOnce({ data: null, error: new Error('fixture-completion-unavailable') });
    await expect(uploadReportImage(input().formData)).resolves.toMatchObject({
      ok: false, error: { code: 'UPLOAD_OUTCOME_UNKNOWN' },
    });
    expectFailureDiagnostic('completion', 'outcome_unknown');
    expect(mocks.rpc).toHaveBeenCalledTimes(2);
    expect(mocks.rpc).toHaveBeenNthCalledWith(2, 'finish_report_image_upload', {
      p_reservation_id: reservationId, p_completed: true,
    });
    expect(mocks.recordAuditEvent).not.toHaveBeenCalled();
    expect(mocks.remove).not.toHaveBeenCalled();
    expect(JSON.stringify(vi.mocked(logError).mock.calls)).not.toContain('fixture-completion-unavailable');
  });

  it('does not repeat audit or advertise success if the audit outcome is unconfirmed', async () => {
    mocks.recordAuditEvent.mockRejectedValueOnce(new Error('fixture-audit-response-lost'));
    await expect(uploadReportImage(input().formData)).resolves.toMatchObject({
      ok: false, error: { code: 'UPLOAD_OUTCOME_UNKNOWN' },
    });
    expect(mocks.rpc).toHaveBeenCalledTimes(2);
    expect(mocks.recordAuditEvent).toHaveBeenCalledOnce();
    expect(mocks.remove).not.toHaveBeenCalled();
    expectFailureDiagnostic('audit', 'outcome_unknown');
  });

  it('never sends a write after ordinary edit denial or a locked report', async () => {
    mocks.assertRecordPermission.mockRejectedValueOnce(new ExpectedActionError('FORBIDDEN', '編集できません'));
    await expect(uploadReportImage(input().formData)).resolves.toMatchObject({
      ok: false, error: { code: 'FORBIDDEN' },
    });
    mocks.findReport.mockResolvedValueOnce({ data: { id: reportId, status: 'approved' }, error: null });
    await expect(uploadReportImage(input().formData)).resolves.toMatchObject({
      ok: false, error: { code: 'FORBIDDEN' },
    });
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.upload).not.toHaveBeenCalled();
    expect(mocks.insert).not.toHaveBeenCalled();
    expect(mocks.remove).not.toHaveBeenCalled();
  });
});

describe('report image upload review count', () => {
  it.each([0, 2])('returns only the authorized report count %i, without a signing or audit operation', async count => {
    mocks.countImages.mockResolvedValueOnce({ count, error: null });
    await expect(getReportImageUploadReviewCount(organizationId, reportId)).resolves.toEqual({ ok: true, data: { count } });
    expect(mocks.assertRecordPermission.mock.calls).toEqual([
      [organizationId, 'edit', { reportId }],
      [organizationId, 'view', { reportId }],
    ]);
    expect(mocks.selectMetadata).toHaveBeenCalledExactlyOnceWith('id', { count: 'exact', head: true });
    expect(mocks.countImages).toHaveBeenCalledExactlyOnceWith('report_id', reportId);
    expect(mocks.selectBucket).not.toHaveBeenCalled();
    expect(mocks.insert).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.recordAuditEvent).not.toHaveBeenCalled();
  });

  it('does not query the count without both ordinary edit and view permissions', async () => {
    mocks.assertRecordPermission.mockRejectedValueOnce(new ExpectedActionError('FORBIDDEN', '編集できません'));
    await expect(getReportImageUploadReviewCount(organizationId, reportId)).resolves.toMatchObject({
      ok: false, error: { code: 'FORBIDDEN' },
    });
    mocks.assertRecordPermission.mockResolvedValueOnce({ userId })
      .mockRejectedValueOnce(new ExpectedActionError('FORBIDDEN', '閲覧できません'));
    await expect(getReportImageUploadReviewCount(organizationId, reportId)).resolves.toMatchObject({
      ok: false, error: { code: 'FORBIDDEN' },
    });
    expect(mocks.countImages).not.toHaveBeenCalled();
    expect(mocks.selectBucket).not.toHaveBeenCalled();
    expect(mocks.recordAuditEvent).not.toHaveBeenCalled();
  });

  it('returns a failure, not zero, when the count is unavailable', async () => {
    mocks.countImages.mockResolvedValueOnce({ count: null, error: new Error('fixture-provider-private-detail') });
    const result = await getReportImageUploadReviewCount(organizationId, reportId);
    expect(result).toMatchObject({ ok: false, error: { code: 'UNEXPECTED_ERROR' } });
    expect(JSON.stringify(result)).not.toContain('fixture-provider-private-detail');
    expect(JSON.stringify(vi.mocked(logError).mock.calls)).not.toContain('fixture-provider-private-detail');
    expect(mocks.recordAuditEvent).not.toHaveBeenCalled();
  });
});
