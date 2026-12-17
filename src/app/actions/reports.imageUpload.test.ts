import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ExpectedActionError } from '@/utils/errors';
import { uploadReportImage } from './reports';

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
}));

const organizationId = 'synthetic-org';
const reportId = 'synthetic-report';
const userId = 'synthetic-user';
const sessionId = 'synthetic-session';
const reservationId = 'synthetic-reservation';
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
  mocks.assertRecordPermission.mockResolvedValue({ userId });
  mocks.getAuthedUser.mockResolvedValue({ id: userId, sessionId });
  mocks.findReport.mockResolvedValue({ data: { id: reportId, status: 'draft' }, error: null });
  const reportQuery = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    is: vi.fn().mockReturnThis(),
    maybeSingle: mocks.findReport,
  };
  mocks.insert.mockReturnValue({
    select: vi.fn().mockReturnValue({
      single: vi.fn().mockResolvedValue({ data: { id: 'synthetic-image' }, error: null }),
    }),
  });
  mocks.from.mockImplementation((table: string) => {
    if (table === 'reports') return reportQuery;
    if (table === 'report_images') return { insert: mocks.insert };
    throw new Error('Unexpected table in image upload fixture');
  });
  mocks.rpc.mockImplementation(async (name: string) => ({
    data: name === 'reserve_report_image_upload' ? reservationId : null, error: null,
  }));
  mocks.upload.mockResolvedValue({ error: null });
  mocks.selectBucket.mockReturnValue({ upload: mocks.upload });
  mocks.createSessionClient.mockResolvedValue({
    from: mocks.from, rpc: mocks.rpc, storage: { from: mocks.selectBucket },
  });
  mocks.sanitizeUploadedImage.mockResolvedValue({ bytes: processedBytes, contentType: 'image/webp', extension: 'webp' });
});

describe('report image upload action handoff', () => {
  it('passes only processed bytes to Storage and uses the same path for metadata', async () => {
    const { file, formData } = input();
    await expect(uploadReportImage(formData)).resolves.toEqual({
      ok: true, data: { success: true, imageId: 'synthetic-image' },
    });

    expect(mocks.assertRecordPermission).toHaveBeenCalledWith(organizationId, 'edit', { reportId });
    expect(mocks.sanitizeUploadedImage).toHaveBeenCalledOnce();
    expect(await (mocks.sanitizeUploadedImage.mock.calls[0][0] as File).arrayBuffer()).toEqual(await file.arrayBuffer());
    expect(mocks.selectBucket).toHaveBeenCalledWith('report-images');
    expect(mocks.upload).toHaveBeenCalledOnce();
    const [path, bytes, options] = mocks.upload.mock.calls[0];
    expect(path).toMatch(/^synthetic-org\/synthetic-report\/[^/]+\.webp$/);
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
      details: { imageId: 'synthetic-image', originalContentType: 'image/png', storedContentType: 'image/webp', originalSize: file.size, storedSize: processedBytes.length },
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

  it('does not publish metadata or success audit on a Storage failure', async () => {
    mocks.upload.mockResolvedValue({ error: new Error('synthetic-storage-failure') });
    await expect(uploadReportImage(input().formData)).resolves.toMatchObject({
      ok: false, error: { code: 'UNEXPECTED_ERROR' },
    });

    expect(mocks.insert).not.toHaveBeenCalled();
    expect(mocks.recordAuditEvent).not.toHaveBeenCalled();
    expect(mocks.rpc).toHaveBeenNthCalledWith(2, 'finish_report_image_upload', {
      p_reservation_id: reservationId, p_completed: false,
    });
  });
});
