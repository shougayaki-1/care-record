// @vitest-environment jsdom
import JSZip from 'jszip';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ download: vi.fn(), pdf: vi.fn() }));
vi.mock('@/utils/downloadBlob', () => ({ downloadBlob: state.download }));
vi.mock('@react-pdf/renderer', () => ({ pdf: state.pdf }));
vi.mock('@/components/pdf/ServiceRecordDocument', () => ({ ServiceRecordDocument: () => null }));

import { buildReportFileName, downloadReportZip, uniqueReportZipNames } from './reportZipExport';
import type { PdfReportData } from '@/components/pdf/ServiceRecordDocument';

function report(index: number): PdfReportData {
  return {
    id: `report-${index}`, clientName: '同名', helperName: 'staff',
    startAt: '2026-10-01T00:00:00Z', endAt: '2026-10-01T01:00:00Z', data: {}, template: [],
  };
}
const toBuffer = (blob: Blob) => new Promise<ArrayBuffer>((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result as ArrayBuffer);
  reader.onerror = reject;
  reader.readAsArrayBuffer(blob);
});

beforeEach(() => {
  vi.clearAllMocks();
  state.pdf.mockImplementation(({ props }) => ({ toBlob: async () => new Blob([props.reports[0].id]) }));
});

describe('shift PDF ZIP', () => {
  it('preserves existing unique names when a duplicate suffix would otherwise collide', () => {
    expect(uniqueReportZipNames(['同名.pdf', '同名.pdf', '同名_2.pdf', '同名.pdf']))
      .toEqual(['同名.pdf', '同名_3.pdf', '同名_2.pdf', '同名_4.pdf']);
  });

  it('writes 501 distinct PDFs to the actual ZIP despite identical input filenames', async () => {
    const entries = Array.from({ length: 501 }, (_, i) => ({ data: report(i + 1), fileName: '同名記録.pdf' }));
    await downloadReportZip(entries, '合成');
    expect(state.pdf).toHaveBeenCalledTimes(501);
    expect(state.download).toHaveBeenCalledOnce();
    expect(state.download.mock.calls[0][1]).toBe('合成.zip');
    const archive = await JSZip.loadAsync(await toBuffer(state.download.mock.calls[0][0]));
    expect(Object.keys(archive.files)).toHaveLength(501);
    await expect(archive.file('同名記録.pdf')!.async('string')).resolves.toBe('report-1');
    await expect(archive.file('同名記録_501.pdf')!.async('string')).resolves.toBe('report-501');
  });

  it('keeps 501 slash-labelled reports as uniquely named flat PDFs inside the actual ZIP', async () => {
    const exemplar = report(1);
    const name = (serviceType: string) => buildReportFileName(
      exemplar.clientName, serviceType, exemplar.startAt, exemplar.endAt,
    );
    const entries = Array.from({ length: 501 }, (_, i) => ({
      data: report(i + 1),
      fileName: name(i === 0 ? '生活_身体' : '生活/身体'),
    }));

    await downloadReportZip(entries, '合成');

    const archive = await JSZip.loadAsync(await toBuffer(state.download.mock.calls[0][0]));
    expect(Object.values(archive.files)).toHaveLength(501);
    expect(Object.values(archive.files).every((entry) => !entry.dir && !entry.name.includes('/'))).toBe(true);
    const extracted = await Promise.all(Object.values(archive.files).map((entry) => entry.async('string')));
    expect(new Set(extracted)).toEqual(new Set(entries.map(({ data }) => data.id)));
    await expect(archive.file(name('生活_身体'))!.async('string')).resolves.toBe('report-1');
    await expect(archive.file(name('生活_身体').replace(/\.pdf$/, '_501.pdf'))!.async('string')).resolves.toBe('report-501');
  });

  it('avoids case and Unicode-equivalent collisions while reserving suffixes', () => {
    expect(uniqueReportZipNames(['CAFÉ.pdf', 'cafe\u0301.pdf', 'Café_2.PDF']))
      .toEqual(['CAFÉ.pdf', 'cafe\u0301_3.pdf', 'Café_2.PDF']);
  });

  it('uses the same flat filename for direct single PDF downloads', async () => {
    await downloadReportZip([{ data: report(1), fileName: '利用者_移動/身体:訪問.pdf' }], '合成');
    expect(state.download).toHaveBeenCalledWith(expect.any(Blob), '利用者_移動_身体_訪問.pdf');
  });

  it.each([1, 2])('revalidates after assembling %i PDF(s) and does not start a download if the manifest changed', async (count) => {
    const entries = Array.from({ length: count }, (_, index) => ({ data: report(index + 1), fileName: '同名記録.pdf' }));
    const guard = vi.fn(async () => {
      expect(state.pdf).toHaveBeenCalledTimes(count);
      throw new Error('report manifest changed');
    });
    await expect(downloadReportZip(entries, '合成', undefined, guard)).rejects.toThrow('report manifest changed');
    expect(guard).toHaveBeenCalledOnce();
    expect(state.download).not.toHaveBeenCalled();
  });

  it('checks the scope after a deferred PDF render and never downloads its stale output', async () => {
    const controller = new AbortController();
    let finish!: () => void;
    state.pdf.mockImplementationOnce(() => ({ toBlob: () => new Promise<Blob>((resolve) => { finish = () => resolve(new Blob()); }) }));
    const operation = downloadReportZip([{ data: report(1), fileName: 'single.pdf' }], '試作', controller.signal);
    await vi.waitFor(() => expect(state.pdf).toHaveBeenCalledOnce());
    controller.abort();
    finish();
    await expect(operation).rejects.toMatchObject({ name: 'AbortError' });
    expect(state.download).not.toHaveBeenCalled();
  });
});
