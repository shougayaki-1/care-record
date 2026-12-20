import React from 'react';
import { downloadBlob } from '@/utils/downloadBlob';
import type { DocumentProps } from '@react-pdf/renderer';
import JSZip from 'jszip';
import type { PdfReportData } from '@/components/pdf/ServiceRecordDocument';

type PdfEntry = {
  data: PdfReportData;
  fileName: string;
};

export async function downloadReportZip(
  entries: PdfEntry[], zipBaseName: string, signal?: AbortSignal, beforeDownload?: () => Promise<void>,
): Promise<void> {
  signal?.throwIfAborted();
  if (entries.length === 0) return;

  const [{ pdf }, { ServiceRecordDocument }] = await Promise.all([
    import('@react-pdf/renderer'),
    import('@/components/pdf/ServiceRecordDocument'),
  ]);
  signal?.throwIfAborted();

  if (entries.length === 1) {
    const document = React.createElement(ServiceRecordDocument, { reports: [entries[0].data] }) as React.ReactElement<DocumentProps>;
    const blob = await pdf(document).toBlob();
    signal?.throwIfAborted();
    if (beforeDownload) await beforeDownload();
    signal?.throwIfAborted();
    downloadBlob(blob, entries[0].fileName);
    return;
  }

  const zip = new JSZip();
  const names = uniqueReportZipNames(entries.map(({ fileName }) => fileName));
  for (const [index, entry] of entries.entries()) {
    signal?.throwIfAborted();
    const document = React.createElement(ServiceRecordDocument, { reports: [entry.data] }) as React.ReactElement<DocumentProps>;
    const blob = await pdf(document).toBlob();
    signal?.throwIfAborted();
    zip.file(names[index], blob);
  }
  const zipBlob = await zip.generateAsync({ type: 'blob' });
  signal?.throwIfAborted();
  if (beforeDownload) await beforeDownload();
  signal?.throwIfAborted();
  downloadBlob(zipBlob, `${zipBaseName}.zip`);
}

export function uniqueReportZipNames(names: readonly string[]): string[] {
  const reserved = new Set(names);
  const assigned = new Set<string>();
  return names.map((name) => {
    let unique = name;
    if (assigned.has(unique)) {
      const suffix = name.toLowerCase().endsWith('.pdf') ? name.slice(-4) : '';
      const base = suffix ? name.slice(0, -suffix.length) : name;
      let duplicate = 2;
      do { unique = `${base}_${duplicate++}${suffix}`; } while (reserved.has(unique) || assigned.has(unique));
    }
    assigned.add(unique);
    return unique;
  });
}

export function buildReportFileName(
  clientName: string,
  serviceTypeName: string | null,
  startAt: string,
  endAt: string
): string {
  const dateStr = new Date(startAt).toISOString().slice(0, 10).replace(/-/g, '');
  const startTime = formatTime(startAt);
  const endTime = formatTime(endAt);
  const typeLabel = serviceTypeName ? `_${serviceTypeName}` : '';
  return `${clientName}${typeLabel}_${dateStr}_${startTime}-${endTime}.pdf`;
}

function formatTime(iso: string): string {
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}`;
}
