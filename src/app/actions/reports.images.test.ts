import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ExpectedActionError } from '@/utils/errors';
import { getReportImages, verifyRecordPrefillTarget } from './reports';

const mocks = vi.hoisted(() => ({
  assertRecordPermission: vi.fn(),
  createSessionClient: vi.fn(),
  recordAuditEvent: vi.fn(),
  findReport: vi.fn(),
  fromReports: vi.fn(),
  selectReport: vi.fn(),
  filterReportId: vi.fn(),
  filterReportDeletedAt: vi.fn(),
  fromImages: vi.fn(),
  selectImages: vi.fn(),
  filterImagesReportId: vi.fn(),
  selectBucket: vi.fn(),
  createSignedUrl: vi.fn(),
}));

vi.mock('@/utils/supabase/auth', () => ({
  assertRecordPermission: mocks.assertRecordPermission,
  createSessionClient: mocks.createSessionClient,
}));
vi.mock('@/utils/supabase/audit', () => ({ recordAuditEvent: mocks.recordAuditEvent }));
vi.mock('@/utils/uploadSecurity', () => ({ sanitizeUploadedImage: vi.fn() }));
vi.mock('@/utils/log', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/utils/log')>(),
  logError: vi.fn(),
}));

const organizationId = 'synthetic-organization';
const reportId = 'synthetic-report';
const userId = 'synthetic-viewer';
const storagePath = 'synthetic-organization/synthetic-report/synthetic-image.webp';
const signedUrl = 'https://storage.example.invalid/synthetic-signature';

beforeEach(() => {
  vi.resetAllMocks();
  mocks.assertRecordPermission.mockResolvedValue({ userId });
  mocks.findReport.mockResolvedValue({ data: { id: reportId }, error: null });
  mocks.filterReportDeletedAt.mockReturnValue({ maybeSingle: mocks.findReport });
  mocks.filterReportId.mockReturnValue({ is: mocks.filterReportDeletedAt });
  mocks.selectReport.mockReturnValue({ eq: mocks.filterReportId });
  mocks.fromReports.mockReturnValue({ select: mocks.selectReport });
  mocks.filterImagesReportId.mockResolvedValue({
    data: [{ id: 'synthetic-image', storage_path: storagePath }],
    error: null,
  });
  mocks.selectImages.mockReturnValue({ eq: mocks.filterImagesReportId });
  mocks.fromImages.mockReturnValue({ select: mocks.selectImages });
  mocks.selectBucket.mockReturnValue({ createSignedUrl: mocks.createSignedUrl });
  mocks.createSignedUrl.mockResolvedValue({ data: { signedUrl }, error: null });
  mocks.createSessionClient
    .mockResolvedValueOnce({ from: mocks.fromReports })
    .mockResolvedValueOnce({ from: mocks.fromImages, storage: { from: mocks.selectBucket } });
});

describe('getReportImages caller-session contract', () => {
  it.each(['UNAUTHENTICATED', 'FORBIDDEN', 'SESSION_EXPIRED'] as const)(
    'does not access image metadata or sign URLs when the view guard returns %s',
    async (code) => {
      mocks.assertRecordPermission.mockRejectedValue(new ExpectedActionError(code, '記録にアクセスできません'));

      await expect(getReportImages(organizationId, reportId)).resolves.toMatchObject({ ok: false, error: { code } });
      expect(mocks.assertRecordPermission).toHaveBeenCalledWith(organizationId, 'view', { reportId });
      expect(mocks.createSessionClient).not.toHaveBeenCalled();
      expect(mocks.fromImages).not.toHaveBeenCalled();
      expect(mocks.createSignedUrl).not.toHaveBeenCalled();
      expect(mocks.recordAuditEvent).not.toHaveBeenCalled();
    },
  );

  it('stops before image operations when the report is not visible to the caller', async () => {
    mocks.findReport.mockResolvedValue({ data: null, error: null });

    await expect(getReportImages(organizationId, reportId)).resolves.toMatchObject({
      ok: false, error: { code: 'NOT_FOUND' },
    });
    expect(mocks.filterReportId).toHaveBeenCalledWith('id', reportId);
    expect(mocks.filterReportDeletedAt).toHaveBeenCalledWith('deleted_at', null);
    expect(mocks.fromImages).not.toHaveBeenCalled();
    expect(mocks.createSignedUrl).not.toHaveBeenCalled();
    expect(mocks.recordAuditEvent).not.toHaveBeenCalled();
  });

  it('signs only caller-visible image rows and audits a count without the signed URL', async () => {
    await expect(getReportImages(organizationId, reportId)).resolves.toEqual({
      ok: true, data: [{ id: 'synthetic-image', url: signedUrl }],
    });
    expect(mocks.assertRecordPermission).toHaveBeenCalledWith(organizationId, 'view', { reportId });
    expect(mocks.createSessionClient).toHaveBeenCalledTimes(2);
    expect(mocks.fromReports).toHaveBeenCalledWith('reports');
    expect(mocks.fromImages).toHaveBeenCalledWith('report_images');
    expect(mocks.selectImages).toHaveBeenCalledWith('id, storage_path');
    expect(mocks.filterImagesReportId).toHaveBeenCalledWith('report_id', reportId);
    expect(mocks.selectBucket).toHaveBeenCalledWith('report-images');
    expect(mocks.createSignedUrl).toHaveBeenCalledTimes(1);
    expect(mocks.createSignedUrl).toHaveBeenCalledWith(storagePath, 300);
    expect(mocks.recordAuditEvent).toHaveBeenCalledTimes(1);
    expect(mocks.recordAuditEvent).toHaveBeenCalledWith({
      organizationId,
      actorId: userId,
      action: 'report_image.view',
      resourceType: 'report',
      resourceId: reportId,
      details: { imageCount: 1 },
    });
  });

  it('returns a generic failure and does not write a success audit when signing fails', async () => {
    const internalDetail = 'synthetic-storage-internal-detail';
    mocks.createSignedUrl.mockResolvedValue({ data: null, error: new Error(internalDetail) });

    const result = await getReportImages(organizationId, reportId);
    expect(result).toEqual({
      ok: false, error: { code: 'UNEXPECTED_ERROR', message: '処理に失敗しました。時間をおいて再度お試しください。' },
    });
    expect(JSON.stringify(result)).not.toContain(internalDetail);
    expect(mocks.recordAuditEvent).not.toHaveBeenCalled();
  });
});

describe('MCP ordinary-form target guard',()=>{
  const org='00000000-0000-4000-8000-000000000001',client='00000000-0000-4000-8000-000000000002',report='00000000-0000-4000-8000-000000000003';
  function recordRead(version:number,status='remanded'){
    const query={select:vi.fn(),eq:vi.fn(),is:vi.fn(),maybeSingle:vi.fn().mockResolvedValue({data:{id:report,client_id:client,current_version:version,status},error:null})};
    query.select.mockReturnValue(query);query.eq.mockReturnValue(query);query.is.mockReturnValue(query);
    mocks.createSessionClient.mockReset().mockResolvedValue({from:vi.fn().mockReturnValue(query)});
    return query;
  }
  it('reuses ordinary view and create checks without reading a nonexistent record',async()=>{
    expect(await verifyRecordPrefillTarget(org,client,null,0,'new')).toEqual({ok:true,data:{authorized:true}});
    expect(mocks.assertRecordPermission.mock.calls).toEqual([[org,'view',{clientId:client,reportId:null}],[org,'create',{clientId:client,reportId:null}]]);
    expect(mocks.createSessionClient).not.toHaveBeenCalled();
  });
  it('reuses view and edit checks and rechecks the exact current record state and version',async()=>{
    const query=recordRead(2);
    expect(await verifyRecordPrefillTarget(org,client,report,2,'remanded')).toEqual({ok:true,data:{authorized:true}});
    expect(mocks.assertRecordPermission.mock.calls).toEqual([[org,'view',{clientId:client,reportId:report}],[org,'edit',{clientId:client,reportId:report}]]);
    expect(query.eq.mock.calls).toEqual([['id',report],['client_id',client]]);
    expect(await verifyRecordPrefillTarget(org,client,report,1,'remanded')).toMatchObject({ok:false,error:{code:'VERSION_CONFLICT'}});
    recordRead(2,'approved');
    expect(await verifyRecordPrefillTarget(org,client,report,2,'remanded')).toMatchObject({ok:false,error:{code:'VERSION_CONFLICT'}});
  });
  it('denies adoption when current assignment edit permission is missing',async()=>{
    mocks.assertRecordPermission.mockResolvedValueOnce({userId}).mockRejectedValueOnce(new ExpectedActionError('FORBIDDEN','対象外です'));
    expect(await verifyRecordPrefillTarget(org,client,report,2,'remanded')).toMatchObject({ok:false,error:{code:'FORBIDDEN'}});
    expect(mocks.assertRecordPermission).toHaveBeenCalledTimes(2);
    expect(mocks.createSessionClient).not.toHaveBeenCalled();
  });
});
