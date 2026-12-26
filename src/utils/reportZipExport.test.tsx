// @vitest-environment jsdom
import JSZip from 'jszip';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ download: vi.fn(), pdf: vi.fn() }));
vi.mock('@/utils/downloadBlob', () => ({ downloadBlob: state.download }));
vi.mock('@react-pdf/renderer', () => ({ pdf: state.pdf }));
vi.mock('@/components/pdf/ServiceRecordDocument', () => ({ ServiceRecordDocument: () => null }));

import { downloadReportZip, uniqueReportZipNames } from './reportZipExport';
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
    await downloadReportZip(entries, new Date('2026-09-30T15:01:00Z'));
    expect(state.pdf).toHaveBeenCalledTimes(501);
    expect(state.download).toHaveBeenCalledOnce();
    expect(state.download.mock.calls[0][1]).toBe('サービス提供記録_20261001.zip');
    const archive = await JSZip.loadAsync(await toBuffer(state.download.mock.calls[0][0]));
    expect(Object.keys(archive.files)).toHaveLength(501);
    await expect(archive.file('サービス提供記録_20261001_0900-1000.pdf')!.async('string')).resolves.toBe('report-1');
    await expect(archive.file('サービス提供記録_20261001_0900-1000_501.pdf')!.async('string')).resolves.toBe('report-501');
  });

  it('keeps 501 slash-labelled reports as uniquely named flat PDFs inside the actual ZIP', async () => {
    const entries = Array.from({ length: 501 }, (_, i) => ({
      data: { ...report(i + 1), clientName: '利用/者' },
      fileName: i === 0 ? '生活_身体.pdf' : '生活/身体.pdf',
    }));

    await downloadReportZip(entries, new Date('2026-09-30T15:01:00Z'));

    const archive = await JSZip.loadAsync(await toBuffer(state.download.mock.calls[0][0]));
    expect(Object.values(archive.files)).toHaveLength(501);
    expect(Object.values(archive.files).every((entry) => !entry.dir && !entry.name.includes('/'))).toBe(true);
    const extracted = await Promise.all(Object.values(archive.files).map((entry) => entry.async('string')));
    expect(new Set(extracted)).toEqual(new Set(entries.map(({ data }) => data.id)));
    expect(Object.keys(archive.files).every((name) => /^サービス提供記録_20261001_0900-1000(?:_\d+)?\.pdf$/.test(name))).toBe(true);
  });

  it('avoids case and Unicode-equivalent collisions while reserving suffixes', () => {
    expect(uniqueReportZipNames(['CAFÉ.pdf', 'cafe\u0301.pdf', 'Café_2.PDF']))
      .toEqual(['CAFÉ.pdf', 'cafe\u0301_3.pdf', 'Café_2.PDF']);
  });

  it.each([
    ['2026-06-30T23:00:00Z', '2026-07-01T00:00:00Z', '20260701_0800-0900'],
    ['2026-07-01T23:30:00+09:00', '2026-07-02T00:00:00+09:00', '20260701_2330-20260702_0000'],
  ])('only uses JST dates and times for direct PDF downloads (%s)', async (startAt, endAt, suffix) => {
    const data = { ...report(1), startAt, endAt, data: { note: '自由記述' } };
    const entry = { data, fileName: '利用者_移動/身体:訪問.pdf' };
    await downloadReportZip([entry], new Date());
    expect(state.download).toHaveBeenCalledWith(expect.any(Blob), `サービス提供記録_${suffix}.pdf`);
  });

  it.each(['../利用者', '2026-02-30T11:30:00Z', '2026-10-01T10:00:00'])('uses a neutral fallback for invalid or ambiguous timestamp %s', async (endAt) => {
    await downloadReportZip([{ data: { ...report(1), endAt } }], new Date());
    expect(state.download).toHaveBeenCalledWith(expect.any(Blob), 'サービス提供記録.pdf');
  });

  it.each([1, 2])('revalidates after assembling %i PDF(s) and does not start a download if the manifest changed', async (count) => {
    const entries = Array.from({ length: count }, (_, index) => ({ data: report(index + 1), fileName: '同名記録.pdf' }));
    const guard = vi.fn(async () => {
      expect(state.pdf).toHaveBeenCalledTimes(count);
      throw new Error('report manifest changed');
    });
    await expect(downloadReportZip(entries, new Date('2026-09-30T15:01:00Z'), undefined, guard)).rejects.toThrow('report manifest changed');
    expect(guard).toHaveBeenCalledOnce();
    expect(state.download).not.toHaveBeenCalled();
  });

  it('checks the scope after a deferred PDF render and never downloads its stale output', async () => {
    const controller = new AbortController();
    let finish!: () => void;
    state.pdf.mockImplementationOnce(() => ({ toBlob: () => new Promise<Blob>((resolve) => { finish = () => resolve(new Blob()); }) }));
    const operation = downloadReportZip([{ data: report(1) }], new Date(), controller.signal);
    await vi.waitFor(() => expect(state.pdf).toHaveBeenCalledOnce());
    controller.abort();
    finish();
    await expect(operation).rejects.toMatchObject({ name: 'AbortError' });
    expect(state.download).not.toHaveBeenCalled();
  });
});
