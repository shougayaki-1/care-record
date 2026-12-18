import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ExpectedActionError } from '@/utils/errors';
import { logError } from '@/utils/log';
import { getReportImageUploadReviewCount, reconcileReportImageUpload, uploadReportImage } from './reports';

const mocks = vi.hoisted(() => ({
  machineUpload: vi.fn(),
  machineRecovery: vi.fn(),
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
vi.mock('@/utils/reportImageMachineWriter', () => ({
  storeReportImageThroughMachine: mocks.machineUpload,
  recoverReportImageThroughMachine: mocks.machineRecovery,
}));
vi.mock('@/utils/supabase/audit', () => ({ recordAuditEvent: mocks.recordAuditEvent }));
vi.mock('@/utils/uploadSecurity', () => ({ sanitizeUploadedImage: mocks.sanitizeUploadedImage }));
vi.mock('@/utils/log', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/utils/log')>(),
  logError: vi.fn(),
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

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('CARE_REPORT_IMAGE_RECOVERY_ENABLED', 'false');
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
    data: ['reserve_report_image_upload', 'reserve_report_image_machine'].includes(name) ? reservationId : null, error: null,
  }));
  mocks.upload.mockResolvedValue({ data: storageReceipt, error: null });
  mocks.selectBucket.mockReturnValue({ upload: mocks.upload, remove: mocks.remove });
  mocks.createSessionClient.mockResolvedValue({
    from: mocks.from, rpc: mocks.rpc, storage: { from: mocks.selectBucket },
  });
  mocks.sanitizeUploadedImage.mockResolvedValue({ bytes: processedBytes, contentType: 'image/webp', extension: 'webp' });
});

afterEach(() => vi.unstubAllEnvs());

describe('dedicated report image path', () => {
  it('delegates real bound identifiers to the dedicated path without legacy side effects', async () => {
    vi.stubEnv('CARE_REPORT_IMAGE_WRITER_ENABLED', 'true');
    mocks.machineUpload.mockResolvedValue({ kind: 'complete', imageId: storedImageId });
    const { formData } = input();
    await expect(uploadReportImage(formData)).resolves.toEqual({
      ok: true, data: { success: true, imageId: storedImageId },
    });
    expect(mocks.rpc).toHaveBeenCalledWith('reserve_report_image_machine', {
      p_organization: organizationId, p_report: reportId,
    });
    expect(mocks.machineUpload).toHaveBeenCalledWith(expect.objectContaining({
      organizationId, reportId, reservationId, actorId: userId, actorSessionId: sessionId,
    }));
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    expect(mocks.upload).not.toHaveBeenCalled();
    expect(mocks.insert).not.toHaveBeenCalled();
    expect(mocks.recordAuditEvent).not.toHaveBeenCalled();
  });

  it.each(['pending', 'error'] as const)('does not use the legacy path when dedicated status is %s', async (status) => {
    vi.stubEnv('CARE_REPORT_IMAGE_WRITER_ENABLED', 'true');
    if (status === 'error') mocks.machineUpload.mockRejectedValue(new Error('fixture transport failure'));
    else mocks.machineUpload.mockResolvedValue({ kind: status });
    await expect(uploadReportImage(input().formData)).resolves.toMatchObject({
      ok: false, error: { code: 'UPLOAD_OUTCOME_UNKNOWN' },
    });
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    expect(mocks.upload).not.toHaveBeenCalled();
    expect(mocks.remove).not.toHaveBeenCalled();
    expect(mocks.insert).not.toHaveBeenCalled();
    expect(mocks.recordAuditEvent).not.toHaveBeenCalled();
  });
});

describe('explicit image recovery rollout', () => {
  const org = '00000000-0000-4000-8000-000000000021';
  const report = '00000000-0000-4000-8000-000000000022';
  const attempt = '00000000-0000-4000-8000-000000000023';
  const args = { p_organization: org, p_report: report, p_attempt: attempt };
  const recoveryInput = () => {
    const { formData } = input();
    formData.set('organizationId', org);
    formData.set('reportId', report);
    formData.set('imageAttemptId', attempt);
    return formData;
  };
  function activate() {
    vi.stubEnv('CARE_REPORT_IMAGE_WRITER_ENABLED', 'true');
    vi.stubEnv('CARE_REPORT_IMAGE_RECOVERY_ENABLED', 'true');
  }

  it('does not call recovery SQL or mint a verifier when the new rollout is off', async () => {
    vi.stubEnv('CARE_REPORT_IMAGE_WRITER_ENABLED', 'true');
    await expect(reconcileReportImageUpload(org, report, attempt)).resolves.toEqual({ ok: true, data: { status: 'unverified' } });
    expect(mocks.assertRecordPermission).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.machineRecovery).not.toHaveBeenCalled();
  });

  it('claims one original operation using its correlation ID and no client path', async () => {
    activate();
    mocks.rpc.mockResolvedValueOnce({ data: reservationId, error: null });
    mocks.machineUpload.mockResolvedValueOnce({ kind: 'complete', imageId: storedImageId });
    await expect(uploadReportImage(recoveryInput())).resolves.toMatchObject({ ok: true });
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith('reserve_report_image_machine_attempt', args);
    expect(mocks.machineUpload).toHaveBeenCalledOnce();
    expect(mocks.upload).not.toHaveBeenCalled();
  });

  it.each(['replayed', 'transport lost'] as const)('never enters either writer when the correlated reserve is %s', async reason => {
    activate();
    if (reason === 'replayed') mocks.rpc.mockResolvedValueOnce({ data: null, error: null });
    else mocks.rpc.mockRejectedValueOnce(new Error('fixture'));
    await expect(uploadReportImage(recoveryInput())).resolves.toMatchObject({ ok: false, error: { code: 'UPLOAD_OUTCOME_UNKNOWN' } });
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith('reserve_report_image_machine_attempt', args);
    expect(mocks.machineUpload).not.toHaveBeenCalled();
    expect(mocks.upload).not.toHaveBeenCalled();
  });

  it('rechecks edit and live actor permission before reconciliation; only the bounded state returns', async () => {
    activate();
    mocks.machineRecovery.mockResolvedValueOnce('published');
    await expect(reconcileReportImageUpload(org, report, attempt)).resolves.toEqual({ ok: true, data: { status: 'published' } });
    expect(mocks.assertRecordPermission).toHaveBeenCalledExactlyOnceWith(org, 'edit', { reportId: report });
    expect(mocks.machineRecovery).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      organizationId: org, reportId: report, attemptId: attempt, actorId: userId, actorSessionId: sessionId,
    }));
    expect(mocks.machineUpload).not.toHaveBeenCalled();
    expect(mocks.upload).not.toHaveBeenCalled();
    expect(mocks.remove).not.toHaveBeenCalled();
    expect(mocks.recordAuditEvent).not.toHaveBeenCalled();
  });

  it('does not reconcile an approved record or an altered authenticated actor', async () => {
    activate();
    mocks.findReport.mockResolvedValueOnce({ data: { id: report, status: 'approved' }, error: null });
    await expect(reconcileReportImageUpload(org, report, attempt)).resolves.toEqual({ ok: true, data: { status: 'unverified' } });
    mocks.getAuthedUser.mockResolvedValueOnce({ id: 'different synthetic actor', sessionId });
    await expect(reconcileReportImageUpload(org, report, attempt)).resolves.toEqual({ ok: true, data: { status: 'unverified' } });
    expect(mocks.machineRecovery).not.toHaveBeenCalled();
  });
});

describe('report image upload action handoff', () => {
  it('passes only processed bytes to Storage and uses the same path for metadata', async () => {
    const { file, formData } = input();
    await expect(uploadReportImage(formData)).resolves.toEqual({
      ok: true, data: { success: true, imageId: storedImageId },
    });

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

  it('cancels a reservation without touching Storage or metadata on an ordinary decoder rejection', async () => {
    mocks.sanitizeUploadedImage.mockRejectedValue(new ExpectedActionError('VALIDATION_ERROR', '画像を確認してください'));
    await expect(uploadReportImage(input().formData)).resolves.toMatchObject({
      ok: false, error: { code: 'VALIDATION_ERROR' },
    });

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
      expect(logError).toHaveBeenCalledExactlyOnceWith('report_image_upload_outcome_unknown', { phase: 'storage' });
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
    expect(logError).toHaveBeenCalledExactlyOnceWith('report_image_upload_outcome_unknown', { phase: 'storage' });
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
      expect(logError).toHaveBeenCalledExactlyOnceWith('report_image_upload_outcome_unknown', { phase: 'metadata' });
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
      expect(logError).toHaveBeenCalledExactlyOnceWith('report_image_upload_outcome_unknown', { phase: 'edit_recheck' });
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
    expect(logError).toHaveBeenCalledExactlyOnceWith('report_image_upload_outcome_unknown', { phase: 'edit_recheck' });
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
    expect(logError).toHaveBeenCalledExactlyOnceWith('report_image_upload_outcome_unknown', { phase: 'audit' });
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
